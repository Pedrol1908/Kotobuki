'use strict';

// Desktop DownloadStore runs at most three requests. Each row has a stable
// identity and each attempt receives its own Rust-side cancellation token.
const downloads = (() => {
  let serial = 0,
    clearing = false,
    workers = 0,
    refresh = 0,
    listing = 0;
  const jobs = downloadTasks;
  const active = (task) => ['waiting', 'active', 'cancelling'].includes(task.state);
  const find = (id) => jobs.find((x) => x.id === Number(id));
  const status = {
    waiting: '等待中',
    active: '下载中',
    cancelling: '正在取消',
    cancelled: '已取消',
    failed: '失败',
    done: '已完成',
  };
  const tracksOnDisk = () =>
    tracks.filter((t) => t.download).sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
  const size = (n) =>
    n >= 1073741824
      ? (n / 1073741824).toFixed(2) + ' GB'
      : n >= 1048576
        ? (n / 1048576).toFixed(1) + ' MB'
        : n >= 1024
          ? (n / 1024).toFixed(1) + ' KB'
          : n + ' B';
  function stats() {
    const saved = tracksOnDisk();
    return '已下载 ' + saved.length + ' 首 · ' + size(saved.reduce((v, t) => v + (t.byteCount || 0), 0));
  }
  function add(list, level = prefs.download, automatic = false) {
    if (clearing) {
      if (!automatic) toast('正在清空下载，请稍后重试');
      return 0;
    }
    const seen = new Set([...tracks.map((t) => t.id), ...jobs.filter(active).map((x) => x.t.id)]);
    let count = 0;
    for (const t of list) {
      if (!isOnline(t) || seen.has(t.id)) continue;
      seen.add(t.id);
      count++;
      jobs.unshift({ id: ++serial, t, level, state: 'waiting', request: null });
    }
    if (!count) {
      if (!automatic)
        toast(list.some(isOnline) ? '歌曲已下载或已在队列中' : '只支持下载网易云音乐授权的歌曲');
      return 0;
    }
    if (!automatic) toast('已加入 ' + count + ' 个下载任务');
    drain();
    return count;
  }
  function drain() {
    while (workers < 3) {
      const task = jobs.findLast((x) => x.state === 'waiting');
      if (!task) break;
      workers++;
      task.state = 'active';
      run(task).catch(problem);
    }
    showJobs();
  }
  async function reload() {
    const id = ++listing;
    const updated = await rpc('list');
    if (id !== listing) return;
    tracks = updated;
    if (route.name === 'downloads') await render(route);
    const usage = $('#diskStats');
    if (usage) usage.textContent = stats();
  }
  function abort(task) {
    if (!task.request) return Promise.resolve();
    return rpc('cancel', { id: String(task.t.id), request: task.request });
  }
  async function run(task) {
    try {
      // A slow optional source should not hold one of the three download slots.
      let ready = {},
        timer;
      const active = () => task.state === 'active' && timer !== undefined;
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => resolve(ready), 6000);
      });
      const text = await Promise.race([
        lyricData(
          task.t,
          (data) => {
            ready = data;
          },
          active,
        ).catch(() => ready),
        deadline,
      ]).finally(() => {
        clearTimeout(timer);
        timer = undefined;
      });
      if (task.state === 'cancelling') return;
      task.request = await rpc('prepareDownload', { id: String(task.t.id) });
      if (task.state === 'cancelling') return;
      await rpc('download', {
        track: { ...task.t, lyricData: text },
        level: task.level,
        request: task.request,
      });
      task.state = 'done';
      await reload().catch(problem);
    } catch (e) {
      if (task.state !== 'cancelling') {
        task.state = 'failed';
        task.error = e.message;
        toast(task.t.name + ' · ' + e.message);
      }
    } finally {
      if (task.request && task.state !== 'done') await abort(task).catch(() => {});
      task.request = null;
      if (task.state === 'cancelling') task.state = 'cancelled';
      workers--;
      drain();
    }
  }
  async function cancel(id) {
    const task = find(id);
    if (!task || !active(task)) return;
    if (task.state === 'waiting') task.state = 'cancelled';
    else if (task.state === 'active') {
      task.state = 'cancelling';
      await abort(task);
    }
    showJobs();
  }
  function retry(id) {
    if (clearing) return;
    const task = find(id);
    if (!task || !['cancelled', 'failed'].includes(task.state)) return;
    if (tracks.some((x) => x.id === task.t.id) || jobs.some((x) => x.t.id === task.t.id && active(x)))
      return toast('歌曲已下载或已在队列中');
    task.error = '';
    task.state = 'waiting';
    drain();
  }
  function forget(id) {
    const task = find(id);
    if (task && !active(task)) jobs.splice(jobs.indexOf(task), 1);
    showJobs();
  }
  function row(task, progress) {
    const { id, t, level, state, error, request } = task;
    const p = progress?.request === request ? progress : null;
    const percent = p?.expected ? Math.min(100, Math.floor((100 * p.received) / p.expected)) : null;
    const detail = p
      ? ' · ' + size(p.received) + (percent != null ? ' / ' + size(p.expected) + ' · ' + percent + '%' : '')
      : '';
    const action =
      state === 'cancelling'
        ? ''
        : active(task)
          ? pill('cancel', '取消', id)
          : (state === 'done' ? '' : pill('retry', '重试', id)) + pill('forget', '移除记录', id);
    return (
      '<div class="transfer" data-job="' +
      id +
      '">' +
      img(cover(t), 100) +
      '<div><b>' +
      esc(t.name) +
      '</b><small>' +
      esc([levels[level] || level, status[state] + detail, error].filter(Boolean).join(' · ')) +
      '</small>' +
      (state === 'active'
        ? '<progress max="100" ' +
          (percent == null ? '' : 'value="' + percent + '"') +
          ' aria-label="下载进度"></progress>'
        : '') +
      '</div>' +
      action +
      '</div>'
    );
  }
  async function paint() {
    const box = $('#jobs'),
      tick = ++refresh;
    if (!box) return;
    const data = workers ? await rpc('jobs').catch(() => ({})) : {};
    if (tick !== refresh || !box.isConnected) return;
    box.innerHTML = jobs.length
      ? '<div class="transferHead"><b>下载任务</b><span></span>' +
        (jobs.some(active) ? pill('cancelAll', '全部取消') : '') +
        (jobs.some((x) => !active(x)) ? pill('forgetFinished', '清除记录') : '') +
        '</div>' +
        jobs.map((task) => row(task, data[task.t.id])).join('')
      : '';
  }
  async function repair() {
    if (jobs.some(active)) return toast('请先完成或取消下载任务');
    const info = await rpc('repairDownloads');
    await reload();
    toast('已清理 ' + info.missing + ' 条失效记录，更新 ' + info.updated + ' 条大小信息');
  }
  async function clear() {
    if (clearing) return;
    if (!confirm('取消所有下载任务并删除本机已下载的歌曲？此操作无法撤销。手动导入的文件将保留。')) return;
    clearing = true;
    try {
      await actions.cancelAll();
      if (workers)
        await new Promise((resolve) => {
          const timer = setInterval(() => {
            if (!workers) {
              clearInterval(timer);
              resolve();
            }
          }, 100);
        });
      const list = await rpc('list');
      const errors = [];
      for (const t of list.filter((x) => x.download)) {
        try {
          await rpc('remove', { id: String(t.id) });
        } catch (e) {
          errors.push(e.message);
        }
      }
      await reload();
      actions.forgetFinished();
      toast(errors.length ? errors.length + ' 首删除失败，' + errors[0] : '已清空下载');
    } finally {
      clearing = false;
    }
  }
  views.downloads = async (_, seq) =>
    heading(
      '下载',
      pill('open', '打开文件夹', 'folder', 'folder') + pill('settingTab', '下载设置', 'files', 'settings'),
    ) +
    '<div id="jobs"></div><h3 class="downloadStats">' +
    stats() +
    '</h3>' +
    songs(tracksOnDisk(), seq);
  Object.assign(actions, {
    cancel,
    retry,
    forget,
    repairDownloads: repair,
    clearDownloads: clear,
    cancelAll: () => Promise.all(jobs.filter(active).map((task) => cancel(task.id))),
    forgetFinished: () => {
      for (let i = jobs.length - 1; i >= 0; i--) if (!active(jobs[i])) jobs.splice(i, 1);
      showJobs();
    },
    resetCacheCounts: () => {
      if (!confirm('重置自动缓存的播放计数？最近播放和下载文件将保留。')) return;
      counts = {};
      persist();
      toast('已重置播放计数');
    },
  });
  setInterval(() => {
    if (workers) showJobs();
  }, 550);
  return { add, paint, stats };
})();
function download(list, level, automatic) {
  return downloads.add(list, level, automatic);
}
function showJobs() {
  return downloads.paint();
}
