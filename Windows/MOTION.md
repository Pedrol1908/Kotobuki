# Kotobuki 0.9.0 动画核对

对照 [MeloX 桌面端 0b5ee73](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460/MeloXDesktop)。Windows 用 Web Animations、CSS、WebGL 和 Win32 实现。两端渲染器不同，以下参数和测试无法证明逐帧一致。

| 操作 | Mac 版参考 | Windows 实现 |
| --- | --- | --- |
| 展开和收起 | [DesktopPlayerMotion](../MeloXDesktop/Features/Player/DesktopPlayerMotion.swift)、[DesktopRootView](../MeloXDesktop/App/DesktopRootView.swift) | 300 毫秒从底部弹入，退出完成后才移除歌词。中途反向操作从动画当前位置继续。 |
| 歌词、队列、纯封面 | [DesktopNowPlayingReverseMotion](../MeloXDesktop/Features/Player/DesktopNowPlayingReverseMotion.swift) | 内容从 90% 放大。歌词延迟 70 毫秒，透明度过渡 180 毫秒。队列延迟 100 毫秒淡入 300 毫秒。两页直接切换用 92% 缩放和 440 毫秒过渡。 |
| 封面 | [DesktopNowPlayingArtwork](../MeloXDesktop/Features/Player/DesktopNowPlayingArtwork.swift) | 默认暂停缩至 74%，缩放 480 毫秒。播放时用 170 毫秒放大至 1.055 倍，再用 420 毫秒回弹。 |
| 新版歌词 | [Mac 渲染分支](../MeloXDesktop/Features/Player/DesktopPlaybackPositionedLyricsView.swift)、[共享视图](../MeloXShared/LyricsRenderer/MelismaLyricsSurface.swift)、[锁定版本](https://github.com/kmgcc/melismakit/tree/a7d52422dcc91216d06984b52a0448abc34fe9a2) | 以歌词区高度 35% 为中心，默认字号 27。采用 0.55 秒响应、0.75 回弹的弹簧参数，随换行数和副行高度调整。普通换行从 50 毫秒开始错开，焦点后逐行缩短。点击切换用独立的正反向延迟。手动滚动后默认 3 秒恢复跟随，可以在交互设置中更改。 |
| 旧版歌词换行 | [运动参数](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsMotionProfile.swift)、[逐行顺序](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsLinePositionPlanner.swift)、[动态弹簧](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsDynamicSpring.swift) | 流动歌词焦点与封面中心等高，侧栏靠上。播放器正反向逐行延迟分别为 50 和 25 毫秒，侧栏为 20 和 10 毫秒。逐字歌词按两行的间隔调整弹簧。滚动可提前 100 毫秒，着色和系统歌词仍跟随音频。 |
| 长音和间奏 | [长音曲线](../MeloXDesktop/Features/Player/Lyrics/Shared/LyricLongToneEmphasis.swift)、[间奏参数](../MeloXDesktop/Core/Lyrics/AppleMusicInstrumentalBreakMotionProfile.swift) | 按音频时间计算抬升、发光、长音缩放和三点倒计时，长音默认阈值 950 毫秒。间奏提示放在歌词区域下方。 |
| 背景 | [AppleMusicBackdrop](../MeloXDesktop/Features/Player/Background/AppleMusicBackdrop)、[流动光影](../MeloXDesktop/Features/Player/Background/DesktopFlowingLightMotionField.swift) | EXE 内嵌原始五组 41 × 41 双相网格。GPU 直接插值网格顶点，使用预模糊的 300 像素纹理和三层旋转。光影模式沿用按曲目生成的运动通道，色彩场为 Windows 适配。暂停时冻结时钟。 |
| 重拍暗角 | [PlaybackBeatTimeline](../MeloXDesktop/Core/Playback/Analysis/PlaybackBeatTimeline.swift)、[径向渐变](../MeloXDesktop/Features/Player/Background/DesktopNowPlayingRhythmicVignette.swift) | [本机 BeatNet](AUDIO.md) 与起音共同触发。以屏幕对角线的一半为半径，随 320 毫秒脉冲更新三个渐变位置和透明度。 |
| 侧栏和迷你窗口 | [主窗口](../MeloXDesktop/App/DesktopMainWindowConfiguration.swift)、[迷你窗口](../MeloXDesktop/Features/Player/DesktopMiniPlayerWindow.swift) | 侧栏用 280 毫秒展开，屏幕空间充足时窗口扩展 258 个逻辑像素。迷你窗口采用 Win32 定时器连续改变尺寸，收起 320 毫秒、恢复 360 毫秒。 |

相关代码在 [motion.js](ui/motion.js)、[backdrop.js](ui/backdrop.js)、[player.js](ui/player.js)、[style.css](ui/style.css) 和 [desktop.rs](src/desktop.rs)。[界面核对说明](LAYOUT.md)列出了主要窗口的布局依据和 Windows 适配。Windows 不执行 SwiftUI、Metal 或 AppKit。系统字体、长音排版、网格采样、窗口合成及触控手感可能存在差异。

## 0.9.0 的背景动效强度和画质

「Apple Music」按原始网格及三个旋转周期绘制。「流动光影」按 [封面调色](../MeloXDesktop/Core/Artwork/ArtworkFlowingLightPalette.swift) 对 3 × 3 个区域分别取色，用歌曲编号生成 13 个运动通道。前六个控制网格节点，其余七个控制主光、次光、阴影和呼吸幅度。运动以歌曲时间为准，拖动进度条可回到同一段光影。动态强度范围为 0.4 到 1.4，步长 0.1。Windows 使用 WebGL 插值，SwiftUI 的 MeshGradient 和 Core Image 取样会有差异。

| 画质 | Apple Music 背景 | 流动光影 |
| --- | --- | --- |
| 高 | 设备分辨率，目标 60 Hz | 设备分辨率，目标 30 Hz |
| 标准 | 长边最多 960，目标 30 Hz | 长边最多 512，目标 20 Hz，开启重拍暗角时 30 Hz |
| 低 | 长边最多 640，目标 20 Hz | 长边最多 320，目标 15 Hz |

自动画质在标准和低之间切换。程序读取 Windows 节电状态，节电时限制背景更新频率。各档沿用 Mac 源码 0.85 倍目标帧间隔的刷新判断，歌词和窗口动画单独调度。实际刷新受到显卡、显示器和系统合成影响。无 WebGL 或封面解码失败时回退到分层封面动画。

自检分别比较两个播放时刻的采样差异 `lightSeekDelta` 和同一时刻两种动态强度的采样差异 `lightMotionDelta`。减少动态效果时光影使用固定时间。禁用 WebGL 时这两项留空。

## 特殊歌词模式

Mac 工程包含歌词偏好。以下效果按 [MeloX 的播放器](../MeloX/Features/Player/) 移植，并与 Windows 桌面控制栏组合。具体实现见 [eva.js](ui/eva.js)、[lyric-stage.js](ui/lyric-stage.js) 和 [pv-host.js](ui/pv-host.js)。

- EVA 按 70% 拉丁字母占比、7 字和 14 字阈值分组。每组独立打乱版面，单字、拉丁文和长句各 3 种，短句 5 种。按 Swift 的相对坐标排版，140 毫秒淡入淡出。Windows 字形边界额外受可见区域约束，防止竖排截断。
- 天际当前句居中，进场耗时为行时长的 72%，限制在 60 至 460 毫秒。预览句按当前字号的比例缩放。每次换行加入至多 4 组背景字，按四个阶段生长、模糊、淡出，9 秒往返漂移。背景色取自降采样后的封面，使用上游的亮度与饱和度规则。封面不可读取时回退为浅灰。
- [文字 PV](TextPV/README.md) 依据音频时间和歌词偏移驱动，模板上限为 30 或 60 帧每秒。画布处理上一帧时只保留最新待绘制的帧。暂停时停帧。减少动态效果或速度设为 0 时，按每句时长的 58% 取样，上限 1.4 秒。基础动效与原版模板使用不同的渲染方式。
- 全屏歌词下单击切换控件，双击定位。切到队列、迷你窗口、无歌词歌曲或退出沉浸时停止对应画布和文字动画。

## 验证方式

运行[构建脚本](build.ps1)并指定 `-TextPV -SelfTest`。可用以下命令分别复测默认、减少动态效果和禁用 WebGL 三种模式。每次测试会重写 `%TEMP%\Kotobuki-Smoke\results.json`，请依次等待测试结束。这些参数仅用于自检环境，不会更改系统设置。

```powershell
$exe = '.\target\dist\Kotobuki-Windows-x64.exe'
Start-Process -FilePath $exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait
Start-Process -FilePath $exe -ArgumentList '--self-test --reduce-motion' -WindowStyle Hidden -Wait
Start-Process -FilePath $exe -ArgumentList '--self-test --disable-webgl' -WindowStyle Hidden -Wait
```

[集成检查](tests/smoke.js) 记录展开过程中不同的纵向位置、队列透明度、正反向错开时间、歌词位置和迷你窗口尺寸。还会检查快速切歌、连续导航、打断退出、手动滚动后恢复跟随，以及 WebGL 背景九个采样点的 RGB 变化。自检在实际提交网格绘制后、浏览器合成前读取像素，避免读取已经清空的缓冲区。无 WebGL 时检查分层动画。减少动态效果时检查最终状态。

报告中的 `meshDraws` 为采样期间实际调用 WebGL 绘制网格的次数，`rgbDelta` 为前后两次采样 RGB 分量差的绝对值之和。`frames`、`sampleMs`、`medianMs` 和 `p95Ms` 描述隐藏自检窗口在采样期间的 requestAnimationFrame 回调。它们不能代表显示器实际输出的帧率，也未测量 macOS 帧时间。集成检查还会访问公开音乐服务，网络、地区及曲目授权会影响结果。

指定 `-TextPV` 时，报告中的 `textPV.samples` 记录 18 个模板在两个指定时刻的采样哈希与颜色数。测试还验证画布隔离、手势、歌词切换、暂停和基础动效回退。每个模板两次采样不同只能证明画面会变，无法证明与 SwiftUI 输出逐像素吻合。纯 EXE 自检另行检查无组件状态。

## 0.8.0 的换行与悬浮窗

参考 [LyricPlaybackTimeline](../MeloXDesktop/Core/Lyrics/LyricPlaybackTimeline.swift) 识别同时演唱的多行，保持主声部的焦点。关闭「新版流动歌词」并选择「自定义」预设后，可以在「动画」设置逐行延迟、追赶速度、短行直接定位的阈值、焦点颜色提前量，以及移动和缩放回弹。翻译与罗马音的字号、亮度和可见范围可以独立设置。

流动歌词刷新选项为 30、60、90 和 120，默认 60。前三档依据绘制回调时间间隔控制刷新，120 档跟随 WebView2 的动画回调。设备、窗口状态、系统动画设置和渲染负载都会影响实际间隔。

[悬浮歌词](ui/floating.js) 进入和离开控制区时用 160 毫秒调整位置，换行用 380 毫秒淡入并上移。减少动态效果时跳过这些过渡。主窗口发送歌曲和歌词变化，不在两个窗口之间逐帧复制画面。

## 0.7.0 的歌词和性能检查

上游 [f28cf5a](https://github.com/youshen2/MeloX/commit/f28cf5a6032d00b595ff972c7d3cc6a5c9f2872f) 默认启用 MelismaKit。Windows 新版使用独立的 WebView2 绘制实现，参考上游参数，没有内嵌 Swift 渲染库。关闭「设置 → 播放 → 歌词 → 新版流动歌词」即可使用与封面中心对齐的旧版。两个版本分别测试。

新版默认逐行歌词提前 200 毫秒，逐字歌词按时间戳着色，可单独选择应用提前量。译文默认字号为主行的 65%，不透明度为 90%。歌词区域宽度不超过 500 时水平内边距为 20，超过时为一个主行字号。非当前行播放时缩至 97%，暂停时解除缩放和模糊。侧栏无需模糊。Windows 的换行、混色、字号和连续打断弹簧时的速度仍可能与原版不同。现有安装保留已选字号、抬升和偏移等设置。

[时间轴读取](ui/synced.js)支持 TTML 段落、逐字时间、角色、伴唱、译文和罗马音。网易云歌曲可以从 LRC 角色标签恢复 YRC 对唱方向。报告中的 `flowPositions` 是受控换行采样得到的纵向位置数，不代表每秒帧数。

## 首次展开与文字 PV

首次展开时并行准备网格数据和封面，等展开动画完成再初始化 WebGL、编译着色器和上传纹理。展开时以模糊封面填充。后续打开可复用已初始化的渲染器。自检记录不同的垂直位置，并检查首次展开时是否提前切换到网格。

文字 PV 主窗口只保留最新的待绘制状态。绘制应答连续两次超过目标帧间隔的 1.7 倍时，降低画布像素密度，每次乘以 0.78。单次超过目标间隔的 3.5 倍时立即乘以 0.64。蜡笔模板按当前行缓存至多 48 个描边字形。自适应像素密度最低为每个逻辑像素 0.8 个采样像素。连续 90 帧低于目标间隔的 65% 后逐步恢复，暂停时恢复清晰度。1920 像素的长边上限仍然有效。模板时间继续依据音频进度计算。

自检将模板输出复制到专用采样画布再读取像素，避免连续读取使实时画布退回软件渲染。报告中的 `textPV.playedMs` 是测试段音频播放进度，`playingRequests` 是宿主提交给组件的渲染请求数。检查暂停跳转时会等待音频定位完成和旧歌词层消失，再核对当前 EVA 歌词、音频位置和两个播放进度条。
