use super::{audio, Library};
use crate::net::{self, checked, Net};
use anyhow::{ensure, Context, Result};
use md5::{Digest, Md5};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub(super) struct Progress {
    request: String,
    received: u64,
    expected: Option<u64>,
    started: bool,
}

struct Transfer<'a> {
    library: &'a Library,
    key: String,
    request: &'a str,
}

impl Drop for Transfer<'_> {
    fn drop(&mut self) {
        // A cancelled read may finish after the next attempt has started.
        self.library.cancel(&self.key, self.request);
    }
}

struct StagingFile(PathBuf);
impl Drop for StagingFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn source_url(src: &V, id: u64) -> Result<&str> {
    ensure!(
        src["id"] == id && src["freeTrialInfo"].is_null(),
        "当前账号没有该曲目的完整下载权限"
    );
    src["url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .context("无法下载，请检查音质和账号权限")
}

impl Library {
    pub fn jobs(&self) -> V {
        let jobs = self.jobs.lock().unwrap();
        V::Object(
            jobs.iter()
                .map(|(id, p)| {
                    (
                        id.clone(),
                        json!({"request":p.request,"received":p.received,"expected":p.expected}),
                    )
                })
                .collect(),
        )
    }

    pub fn prepare_download(&self, key: &str) -> Result<V> {
        ensure!(
            key.parse::<u64>()
                .is_ok_and(|n| n > 0 && n.to_string() == key),
            "无效的歌曲编号"
        );
        let mut jobs = self.jobs.lock().unwrap();
        ensure!(!jobs.contains_key(key), "已在下载");
        ensure!(jobs.len() < 3, "下载任务已满");
        ensure!(!self.tracks.lock().unwrap().contains_key(key), "已下载");
        let request = hex::encode(rand::random::<[u8; 16]>());
        jobs.insert(
            key.into(),
            Progress {
                request: request.clone(),
                received: 0,
                expected: None,
                started: false,
            },
        );
        Ok(json!(request))
    }
    pub fn cancel(&self, key: &str, request: &str) -> bool {
        let mut jobs = self.jobs.lock().unwrap();
        if jobs.get(key).is_some_and(|p| p.request == request) {
            jobs.remove(key);
            return true;
        }
        false
    }
    fn begin<'a>(&'a self, id: u64, request: &'a str) -> Result<Transfer<'a>> {
        let key = id.to_string();
        let mut jobs = self.jobs.lock().unwrap();
        let p = jobs
            .get_mut(&key)
            .filter(|p| p.request == request && !p.started)
            .context("下载请求已失效")?;
        p.started = true;
        Ok(Transfer {
            library: self,
            key,
            request,
        })
    }
    // Routed only by the isolated --self-test server. Synthetic PCM goes
    // through the same cancellation, file, checksum and index path as HTTP.
    pub fn sample_download(&self, t: V, quality: &str, request: &str, wav: &Path) -> Result<V> {
        struct Sample(fs::File);
        impl Read for Sample {
            fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
                std::thread::sleep(std::time::Duration::from_millis(55));
                let len = b.len().min(2048);
                self.0.read(&mut b[..len])
            }
        }
        let id = t["id"].as_u64().context("无效样本")?;
        let task = self.begin(id, request)?;
        ensure!((990001..=990009).contains(&id), "仅允许自检样本");
        let bytes = fs::read(wav)?;
        let src = json!({"size":bytes.len(),"type":"wav","md5":hex::encode(Md5::digest(&bytes))});
        task.store(
            t,
            &src,
            quality,
            Some(bytes.len() as u64),
            Sample(fs::File::open(wav)?),
        )
    }

    pub fn download(&self, net: &Net, t: V, quality: &str, request: &str) -> Result<V> {
        let id = t["id"].as_u64().context("本音源不提供下载")?;
        let task = self.begin(id, request)?;
        let mut p = json!({"id":id,"level":quality});
        if quality == "sky" {
            p["immerseType"] = json!("c51")
        }
        let d = checked(net.request("/api/song/enhance/download/url/v1", p, "e+")?)?;
        let src = &d["data"];
        let url = source_url(src, id)?;
        task.report(0, None)?;
        let r = net.audio(url, None)?;
        ensure!((200..300).contains(&r.status()), "下载响应无效");
        let len = r.header("content-length").and_then(|s| s.parse().ok());
        task.store(t, src, quality, len, r.into_reader())
    }

    // Only prune missing, player-managed files. Never scan a user's music
    // directory for "orphan" files or remove unrelated imported tracks.
    pub fn repair_downloads(&self) -> Result<V> {
        let jobs = self.jobs.lock().unwrap();
        ensure!(jobs.is_empty(), "请先完成或取消下载任务");
        let mut db = self.tracks.lock().unwrap();
        let mut repaired = db.clone();
        let mut missing = 0;
        let mut updated = 0;
        for (id, track) in db.iter().filter(|(_, t)| t["download"] == true) {
            let path = Path::new(track["file"].as_str().context("下载记录缺少路径")?);
            if path.parent() != Some(&self.music) || !audio(path) {
                continue;
            }
            if !path.try_exists()? {
                repaired.remove(id);
                missing += 1;
            } else {
                let size = path.metadata()?.len();
                if track["byteCount"] != size {
                    repaired.get_mut(id).unwrap()["byteCount"] = json!(size);
                    updated += 1;
                }
            }
        }
        if missing + updated > 0 {
            net::save(&self.index, &serde_json::to_vec(&repaired)?)?;
            *db = repaired;
        }
        Ok(json!({"missing":missing,"updated":updated}))
    }
}
impl Transfer<'_> {
    fn report(&self, received: u64, expected: Option<u64>) -> Result<()> {
        let mut jobs = self.library.jobs.lock().unwrap();
        let progress = jobs
            .get_mut(&self.key)
            .filter(|p| p.request == self.request)
            .context("已取消下载")?;
        progress.received = received;
        progress.expected = expected;
        Ok(())
    }

    fn store(
        &self,
        mut track: V,
        src: &V,
        quality: &str,
        length: Option<u64>,
        mut input: impl Read,
    ) -> Result<V> {
        let advertised = src["size"].as_u64().filter(|&size| size > 0);
        if let (Some(a), Some(b)) = (length, advertised) {
            ensure!(a == b, "下载长度不符")
        }
        let expected = length.or(advertised);
        self.report(0, expected)?;
        let ext = match src["type"]
            .as_str()
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "wav" => "wav",
            "flac" => "flac",
            "m4a" | "mp4" | "aac" => "m4a",
            _ => "mp3",
        };
        let title = track["name"]
            .as_str()
            .unwrap_or("Song")
            .chars()
            .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
            .take(68)
            .collect::<String>();
        let file = self
            .library
            .music
            .join(format!("{} [{}].{ext}", title.trim(), self.key));
        let temp = self
            .library
            .music
            .join(format!(".{}.{}.part", self.key, self.request));
        let out = fs::File::create_new(&temp)?;
        let tmp = StagingFile(temp);
        // Close the writer before StagingFile cleans up, also on errors.
        let mut out = out;
        let mut digest = Md5::new();
        let mut total = 0u64;
        let mut buf = [0; 65536];
        loop {
            let n = input.read(&mut buf)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            ensure!(expected.is_none_or(|v| total <= v), "下载长度不符");
            self.report(total, expected)?;
            out.write_all(&buf[..n])?;
            digest.update(&buf[..n]);
        }
        ensure!(
            total > 0 && expected.is_none_or(|v| v == total),
            "下载长度不符"
        );
        if let Some(hash) = src["md5"].as_str().filter(|s| !s.is_empty()) {
            ensure!(
                hex::encode(digest.finalize()).eq_ignore_ascii_case(hash),
                "文件校验失败"
            );
        }
        out.sync_all()?;
        drop(out);
        track["file"] = json!(file);
        track["download"] = json!(true);
        track["level"] = json!(src["level"].as_str().unwrap_or(quality));
        track["byteCount"] = json!(total);
        track["bitrate"] = src["br"].clone();
        track["format"] = json!(ext);
        track["downloadedAt"] = json!(SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis());
        track["local"] = json!(false);
        // Serialize the final commit with cancellation. Only the live request
        // may publish its staging file and update the library index.
        let mut jobs = self.library.jobs.lock().unwrap();
        ensure!(
            jobs.get(&self.key)
                .is_some_and(|p| p.request == self.request),
            "已取消下载"
        );
        let mut db = self.library.tracks.lock().unwrap();
        ensure!(
            !db.contains_key(&self.key) && !file.try_exists()?,
            "目标文件已存在"
        );
        // MoveFileW fails if another process created the target between the
        // existence check and the move. std::fs::rename replaces the target.
        use std::os::windows::ffi::OsStrExt;
        use windows::{core::PCWSTR, Win32::Storage::FileSystem::MoveFileW};
        let wide = |path: &Path| {
            path.as_os_str()
                .encode_wide()
                .chain([0])
                .collect::<Vec<_>>()
        };
        let (from, to) = (wide(&tmp.0), wide(&file));
        unsafe { MoveFileW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr())) }?;
        db.insert(self.key.clone(), track);
        let save = || net::save(&self.library.index, &serde_json::to_vec(&*db)?);
        if let Err(e) = save() {
            db.remove(&self.key);
            fs::remove_file(&file)?;
            return Err(e);
        }
        jobs.remove(&self.key);
        Ok(json!(true))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture {
        library: Library,
        dir: PathBuf,
    }
    impl Fixture {
        fn new() -> Self {
            let dir =
                std::env::temp_dir().join(format!("Kotobuki-Transfer-{}", rand::random::<u64>()));
            fs::create_dir(&dir).unwrap();
            let library = Library::new(&dir, dir.join("Music")).unwrap();
            Self { library, dir }
        }
        fn token(&self, id: &str) -> String {
            self.library
                .prepare_download(id)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned()
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            // Fixture owns a fresh, unique directory. Only remove its known files.
            for f in ["Song [7].flac", "Song [7].mp3", "external.mp3"] {
                let _ = fs::remove_file(self.library.music.join(f));
            }
            let _ = fs::remove_file(&self.library.index);
            let _ = fs::remove_dir(&self.library.index);
            let _ = fs::remove_dir(&self.library.music);
            let _ = fs::remove_dir(&self.dir);
        }
    }
    #[test]
    fn cancellation_is_per_request() {
        let fixture = Fixture::new();
        let db = &fixture.library;
        let first = fixture.token("7");
        let old = db.begin(7, &first).unwrap();
        assert!(db.begin(7, &first).is_err());
        assert!(db.cancel("7", &first));
        let second = fixture.token("7");
        let live = db.begin(7, &second).unwrap();
        assert!(old.report(5, Some(10)).is_err());
        assert!(!db.cancel("7", &first));
        drop(old);
        live.report(1, Some(4)).unwrap();
        assert_eq!(db.jobs()["7"]["received"], 1);
        assert_eq!(db.jobs()["7"]["expected"], 4);
        assert!(db.prepare_download("7").is_err());
        fixture.token("8");
        fixture.token("9");
        assert!(db.prepare_download("10").is_err());
        assert!(db.repair_downloads().is_err());
    }
    #[test]
    fn reject_trials_truncation_and_invalid_digest() {
        assert!(source_url(&json!({"id":7,"url":"sample","freeTrialInfo":{}}), 7).is_err());
        assert!(source_url(&json!({"id":8,"url":"song"}), 7).is_err());
        let fixture = Fixture::new();
        for src in [
            json!({"size":5}),
            json!({"size":1}),
            json!({"md5":"invalid"}),
        ] {
            let r = fixture.token("7");
            let task = fixture.library.begin(7, &r).unwrap();
            assert!(task
                .store(json!({"id":7}), &src, "standard", None, &b"test"[..])
                .is_err());
            assert_eq!(fs::read_dir(&fixture.library.music).unwrap().count(), 0);
        }
    }
    #[test]
    fn install_reopen_and_prune_missing_downloads() {
        let fixture = Fixture::new();
        let db = &fixture.library;
        let r = fixture.token("7");
        let task = db.begin(7, &r).unwrap();
        let src = json!({"size":4,"type":"flac","md5":"098f6bcd4621d373cade4e832627b4f6"});
        task.store(
            json!({"id":7,"name":"Song"}),
            &src,
            "lossless",
            Some(4),
            &b"test"[..],
        )
        .unwrap();
        assert!(db.prepare_download("7").is_err());
        let fresh = Library::new(&fixture.dir, db.music.clone()).unwrap();
        let t = &fresh.list()[0];
        assert_eq!(t["byteCount"], 4);
        assert_eq!(t["level"], "lossless");
        assert!(t.get("file").is_none());
        let path = fresh.file("7").unwrap();
        fs::write(db.music.join("external.mp3"), b"unrelated").unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(fresh.repair_downloads().unwrap()["missing"], 1);
        assert!(fresh.list().as_array().unwrap().is_empty());
        assert_eq!(
            fs::read(db.music.join("external.mp3")).unwrap(),
            b"unrelated"
        );
    }
    #[test]
    fn index_failure_rolls_back_audio() {
        let fixture = Fixture::new();
        let db = &fixture.library;
        fs::create_dir(&db.index).unwrap();
        let r = fixture.token("7");
        let task = db.begin(7, &r).unwrap();
        assert!(task
            .store(json!({"id":7}), &json!({}), "standard", None, &b"test"[..])
            .is_err());
        assert!(db.list().as_array().unwrap().is_empty());
        assert_eq!(fs::read_dir(&db.music).unwrap().count(), 0);
    }
}
