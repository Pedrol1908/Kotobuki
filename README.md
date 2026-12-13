# Kotobuki · MeloX for Windows

**[下载 Windows 0.7.0，含非商用文字 PV 组件](https://github.com/Pedrol1908/Kotobuki/releases/download/windows-v0.7.0/Kotobuki-Windows-x64-with-TextPV.zip)**　[单独下载 EXE](https://github.com/Pedrol1908/Kotobuki/releases/download/windows-v0.7.0/Kotobuki-Windows-x64.exe)　[全部版本和校验文件](https://github.com/Pedrol1908/Kotobuki/releases)　[Mac 布局对照](Windows/LAYOUT.md)　[功能对照与限制](Windows/PORTING.md)　[原版说明](README.upstream.md)

Kotobuki 是 [youshen2/MeloX](https://github.com/youshen2/MeloX) 的独立 Windows 移植版。基于北京时间 2026 年 12 月 12 日的 [`0b5ee73`](https://github.com/youshen2/MeloX/commit/0b5ee73a9d0adfc4e35620059c90db033efa0460)，保留原始提交历史和 Apple 平台工程。[GitHub fork](https://github.com/Pedrol1908/MeloX) 单独保留上游基线。

这是非官方网易云音乐客户端，未获音乐服务商背书。账号、版权、地区、会员等级及服务变化会影响曲目可用性。播放时会标出试听，下载只接受服务端允许的完整音源。

## 开始使用

1. 在 Windows 10/11 x64 上完整解压 ZIP 后打开 `Kotobuki-Windows-x64.exe`。无需安装 Rust、Node.js 或额外后端。程序未做 Authenticode 签名，请核对下载来源和 SHA-256。缺少运行时的系统可安装 [Microsoft Edge WebView2 Evergreen](https://developer.microsoft.com/microsoft-edge/webview2/)。
2. 首次启动按引导设置偏好，可选择「稍后登录」。点击左侧「搜索」试听，或在「本地音乐」点击右上角「＋」导入文件与文件夹。支持标签、封面、内嵌歌词及同名 LRC。移除本地库条目会保留原文件。删除应用下载的曲目会移除对应下载文件。
3. 开始播放后，点击悬浮播放条的封面进入沉浸播放器。右键歌词可以复制该句。左下账户旁的「…」可打开设置、一起听、听歌识曲和桌面歌词。播放、歌词与均衡器都在「设置 → 播放」。
4. 账号功能可通过二维码或网易云官方网页登录。同步播放记录和听歌时长需在设置中开启。录音识曲仅在主动选择后采集音频，默认 6 秒，可选 3、6、9 秒或持续识别。每 3 秒在本机生成指纹后请求匹配，持续模式只保留最近 9 秒录音。

| 操作 | 快捷键 |
| --- | --- |
| 播放或暂停 | 空格 |
| 快进或后退 5 秒 | → 或 ← |
| 下一首或上一首 | Ctrl + → 或 ← |
| 音量 | ↑ 或 ↓ |
| 歌词、队列、迷你窗口、沉浸窗口 | L、Q、M、F |
| 搜索、设置、关闭面板 | Ctrl + F、Ctrl + 逗号、Esc |

## 0.7.0 本地音乐库与新版桌面歌词

- **本地音乐库**　按 Mac 桌面端的歌手、专辑和歌曲分栏浏览。可以切换封面墙和列表，按年代、专辑艺术家和专辑筛选。右键可收藏、评分、加入歌单或导入歌词。支持智能歌单、有效播放次数、增量扫描和恢复已移除的条目。首次从旧版升级后，重新添加文件夹即可跟踪新文件。[曲库说明与测试范围](Windows/LOCAL.md)
- **本地解码**　新增 AIFF、ALAC、WavPack 和 APE 的 Rust 解码。使用临时 WAV 支持跳转，单首解码后上限为 1.5 GiB。可读取同名图片和目录封面。
- **流动歌词**　默认参考上游 12 月 12 日启用的 MelismaKit 参数。设置中可以切回旧版。新版默认字号 27，当前行中心位于歌词区高度的 35%，支持 TTML 对唱与伴唱、译文和罗马音。点击歌词逐行错开，拖动进度条直接定位。文字 PV 蜡笔模板复用字形，减少重复描边。
- **歌曲标志**　按上游歌曲和专辑的标记，在列表、卡片和播放器标题前显示 🅴。专辑返回的歌曲缺少标记时再查询详情。

## 0.6.0 一起听、私信和下载

- **一起听** 支持邀请、加入、恢复房间和重连。将邀请粘贴进搜索框或「一起听」窗口，确认后加入。房间同步队列、进度和暂停状态。退出后恢复本机循环、随机、自动连播和混音设置。
- **私信** 按 Mac 布局并排显示对话和消息，可拖动分隔线。在右上角发起私信，按备注搜索联系人。歌曲、专辑和歌单可通过私信分享。
- **下载** 支持三首并发、进度、取消和重试。可在设置中单独调整自动缓存音质与播放次数阈值。下载任务随进程结束，已完成的文件可以离线播放。
- **歌词分享** 可长按歌词半秒，选取连续多行，最多 150 个字符。可以复制或调用系统分享。首次打开播放器时延后初始化 WebGL，减轻展开期间的卡顿。文字 PV 在绘制持续落后时降低画布像素密度。
- 保存歌单顺序前检查远端变化。云盘上传区分已收录文件和需要传输的文件。测试使用模拟账号和隔离文件，真实账号仍需联测。详见[账号功能和本地文件](Windows/ACCOUNT.md)。

## 0.5.0 全屏歌词

在「设置 → 播放 → 歌词」选择样式。播放带时间轴的歌曲，点击底部封面或按 F。单击画面可收起或显示控件，双击可定位当前句。可在设置中关闭歌词定位。流动歌词沿用 Mac 桌面布局。其余三种的全屏效果参照上游 MeloX 移动端绘制代码，保留桌面窗口控件。侧栏和迷你窗口仍显示滚动歌词。

- **文字 PV** 可使用 18 套上游模板。按模板设置速度，也可手动调节速度和强度。速度为零时显示静态画面。部分模板含高对比度闪烁，光敏用户请避免使用。
- 原版模板组件 `Kotobuki-TextPV.html` **仅限非商业用途**，由 DanteAlighieri13210914 的 PV Tool 移植。整包解压后和 EXE 放在一起即可。单独运行 EXE 时可在歌词设置中点击下载本版本的组件，或保留基础动效。可用浏览器独立打开组件离线预览。详见[使用与许可](Windows/TextPV/README.md)。
- **EVA** 按句长和语言轮换 14 种版面，使用思源宋体 Heavy 和 Times New Roman。页脚优先显示译文，也可预告下一句并双击跳转。
- **天际歌词** 从封面取色，随播放放大当前句，下一句在下方预览。可单独设置字号、间距、歌词宽度、背景文字分组与漂移。进入此模式默认保持屏幕常亮。
- 修复暂停定位后进度条滞后、较旧版本误报更新及相似曲目重复入队的问题。

## 0.4.0 智能过渡与识曲

- 在「设置 → 播放 → 自动过渡」选择智能过渡或固定交叉淡化。智能模式使用上游 BeatNet 原始权重，根据两首歌的节奏、能量、频谱和响度计算切入点。设置页底部可查看节拍分析详情。首次使用默认关闭自动过渡。
- 启用智能过渡或节拍暗角可能额外读取整首流媒体音频。关闭「分析流媒体歌曲」即可限制流量。文件大小、时长、授权和解码限制请见[音频实现与实测](Windows/AUDIO.md)。
- 「设置 → 功能」可以添加近期云村热播、地区热门、雷达歌单或喜爱歌曲推荐。广播页显示编辑推荐和最新节目，打开播客可搜索当前页的节目标题、播客名和简介。
- 在「听歌识曲」选择持续识别，点击麦克风或系统声音后才请求访问。点击「结束识别」或关闭窗口停止采集。

## 桌面布局

本版按上游 Mac 桌面端布局调整窗口、首页、搜索、新发现、广播、歌单、播放器、引导与设置。[布局对照表](Windows/LAYOUT.md)列出参考文件、尺寸、截图与验证方法。

- 左上三个按钮依次为关闭、最小化和最大化或还原。拖动顶部空白区域移动窗口，拖动边缘调整大小。
- 主页顶部是六张分页快捷卡片。980 × 592 下首屏显示三张，默认 1272 × 600 窗口显示四张。卡片和歌单封面随推荐内容变化。
- 普通播放条最大为 700 × 54。打开歌词或队列时，窗口在屏幕可用范围内扩展 258 个逻辑像素。沉浸模式下左侧是封面和播放控制，右侧为歌词或队列。新版歌词以歌词区为基准定位，旧版与封面中心对齐。
- 迷你模式移入鼠标即可显示工具栏，绿色按钮切换紧凑视图和大封面。歌词和队列可向下展开。红色按钮或 M 键会返回主窗口。

## 播放器动画

点击底栏封面或按 F 展开播放器，按 L、Q 在歌词、队列与纯封面之间切换。暂停时封面缩小，恢复时回弹。按 M 可在主窗口和置顶迷你窗口之间切换。

- 「设置 → 播放」可选择封面流体网格、流动光影或模糊封面。流体网格使用 [上游原始网格](MeloXDesktop/Features/Player/Background/AppleMusicBackdrop) 和 WebGL。关闭「背景随播放流动」可固定背景。WebGL 或封面纹理不可用时会切到分层背景。
- 「歌词样式 → 流动歌词」采用弹簧换行、按方向逐行错开、逐字高亮和长音缩放。滚动查看别的歌词后会自动恢复跟随。
- 程序遵循 Windows 的「动画效果」设置。若展开和滚动都是瞬间完成，可在 Windows 11 的「设置 → 辅助功能 → 视觉效果」检查该选项。
- Windows 用 WebView2 和 Win32 重现上游的动效，字体、画面合成、驱动及刷新率会影响结果。[动画实现与验证范围](Windows/MOTION.md)

## 版本范围

0.7.0 是预览版。已在 Windows 上实际运行并检查在线搜索与试听、离线播放、进度跳转、歌词、公开播客播放、歌单详情、队列和音源包。私信、歌单变更、会员下载、云盘写入、多人同步等仍需真实账户联测。BeatNet 已用合成音频验证，尚未与同一曲库在 Mac 上逐曲比较。文字 PV 在 Windows 上的字体、合成和部分效果尚有差异。Apple Watch、实时活动和灵动岛等没有 Windows 原生等价物。详见 [166 项上游功能对照](Windows/PORTING.md)。

- 设置、播放快照、音乐索引和 WebView2 用户数据位于 `%LOCALAPPDATA%\Kotobuki`。网易云会话使用 Windows DPAPI 按当前用户加密。播放器历史、音乐路径和偏好是本地明文数据。
- 下载目录为 `%USERPROFILE%\Music\Kotobuki`。只导入信任的音乐源包。外部音源收到使用该音源时的搜索词和相应请求。
- Rust 创建 Win32 窗口，负责请求、会话、文件、系统音量与下载。HTML、CSS 和 JavaScript 内嵌于 EXE，WebView2 与 Web Audio 负责界面、解码、均衡和音频过渡。只监听随机本机回环端口，每次启动生成独立随机路径。

## 从源码构建

使用 64 位 Windows、稳定版 Rust GNU 工具链和 MinGW-w64 binutils。确保 `windres`、`dlltool` 和 `as` 在 PATH 中。在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/Pedrol1908/Kotobuki.git
Set-Location Kotobuki\Windows
rustup toolchain install stable-x86_64-pc-windows-gnu --profile minimal --component rustfmt,clippy
$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnu'
.\build.ps1 -SelfTest
```

需要额外生成文字 PV 组件和 ZIP 时，安装 Python 3 并执行 `.\build.ps1 -SelfTest -TextPV`。脚本会校验模板目录、绘制分支和组件摘要。

产物位于 `Windows\target\dist`。省略 `-SelfTest` 可以在依赖准备好后只跑 Rust 测试和构建。自检会向公开音乐接口请求测试数据和试听流，结果可能随网络和授权变化。测试以静音方式在 `%TEMP%\Kotobuki-Smoke` 中运行。可直接向 EXE 传入 `--self-test`，完成后查看该目录下的 `results.json`。不会使用日常登录会话。自检中的模拟写入只检查本地请求及状态。不同屏幕和网络条件可能影响结果。

构建脚本从锁定版本的 `webview2-com-sys` 包读取微软 x64 加载器，使用离线供应目录时可设置 `WEBVIEW2_LOADER` 指向同版本 DLL。开源许可可在「设置 → 高级 → 关于」中查看。更新依赖后可在 Windows 目录运行 `python licenses/generate.py` 刷新汇总。

## 来源与许可

本仓库沿用上游 [GPLv3](LICENSE)。Windows 改动于 2026 年 12 月 13 日加入。原项目的图标、音频指纹、音乐源包和依赖保留各自许可。详见 [Windows 第三方声明](Windows/licenses/NOTICES.txt)、[原版许可说明](README.upstream.md) 与上游资源目录。思源宋体随 EXE 按 [SIL OFL 1.1](MeloX/Resources/Fonts/SourceHanSerif-LICENSE.txt) 分发。可选 [TextPV 组件](Windows/TextPV/) 适用单独的 [PV Tool 非商业许可](MeloX/Resources/PVTool-LICENSE.txt)，EXE 内置基础 CSS 动效。BeatNet 权重由 Mojtaba Heydari 按 CC BY 4.0 授权，采用 MeloX 转换的原始 FP16 参数和 Windows 端的 Rust CPU 推理实现。
