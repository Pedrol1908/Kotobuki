# Kotobuki 0.4.0 动画核对

对照 [MeloX 桌面端 0b5ee73](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460/MeloXDesktop)。Windows 用 Web Animations、CSS、WebGL 和 Win32 实现。两端渲染器不同，以下参数和测试无法证明逐帧一致。

| 操作 | Mac 版参考 | Windows 实现 |
| --- | --- | --- |
| 展开和收起 | [DesktopPlayerMotion](../MeloXDesktop/Features/Player/DesktopPlayerMotion.swift)、[DesktopRootView](../MeloXDesktop/App/DesktopRootView.swift) | 300 毫秒从底部弹入，退出完成后才移除歌词。中途反向操作从动画当前位置继续。 |
| 歌词、队列、纯封面 | [DesktopNowPlayingReverseMotion](../MeloXDesktop/Features/Player/DesktopNowPlayingReverseMotion.swift) | 内容从 90% 放大。歌词延迟 70 毫秒，透明度过渡 180 毫秒。队列延迟 100 毫秒淡入 300 毫秒。两页直接切换用 92% 缩放和 440 毫秒过渡。 |
| 封面 | [DesktopNowPlayingArtwork](../MeloXDesktop/Features/Player/DesktopNowPlayingArtwork.swift) | 默认暂停缩至 74%，缩放 480 毫秒。播放时用 170 毫秒放大至 1.055 倍，再用 420 毫秒回弹。 |
| 歌词换行 | [运动参数](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsMotionProfile.swift)、[逐行顺序](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsLinePositionPlanner.swift)、[动态弹簧](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsDynamicSpring.swift) | 流动歌词焦点与封面中心等高，侧栏靠上。播放器正反向逐行延迟分别为 50 和 25 毫秒，侧栏为 20 和 10 毫秒。逐字歌词按两行的间隔调整弹簧。滚动可提前 100 毫秒，着色和系统歌词仍跟随音频。 |
| 长音和间奏 | [长音曲线](../MeloXDesktop/Features/Player/Lyrics/Shared/LyricLongToneEmphasis.swift)、[间奏参数](../MeloXDesktop/Core/Lyrics/AppleMusicInstrumentalBreakMotionProfile.swift) | 按音频时间计算抬升、发光、长音缩放和三点倒计时，长音默认阈值 950 毫秒。间奏提示放在歌词区域下方。 |
| 背景 | [AppleMusicBackdrop](../MeloXDesktop/Features/Player/Background/AppleMusicBackdrop)、[流动光影](../MeloXDesktop/Features/Player/Background/DesktopFlowingLightMotionField.swift) | EXE 内嵌原始五组 41 × 41 双相网格。GPU 直接插值网格顶点，使用预模糊的 300 像素纹理和三层旋转。光影模式沿用按曲目生成的运动通道，色彩场为 Windows 适配。暂停时冻结时钟。 |
| 节拍暗角 | [PlaybackBeatTimeline](../MeloXDesktop/Core/Playback/Analysis/PlaybackBeatTimeline.swift)、[径向渐变](../MeloXDesktop/Features/Player/Background/DesktopNowPlayingRhythmicVignette.swift) | [本机 BeatNet](AUDIO.md) 与起音共同触发。以屏幕对角线的一半为半径，随 320 毫秒脉冲更新三个渐变位置和透明度。 |
| 侧栏和迷你窗口 | [主窗口](../MeloXDesktop/App/DesktopMainWindowConfiguration.swift)、[迷你窗口](../MeloXDesktop/Features/Player/DesktopMiniPlayerWindow.swift) | 侧栏用 280 毫秒展开，屏幕空间充足时窗口扩展 258 个逻辑像素。迷你窗口采用 Win32 定时器连续改变尺寸，收起 320 毫秒、恢复 360 毫秒。 |

相关代码在 [motion.js](ui/motion.js)、[backdrop.js](ui/backdrop.js)、[player.js](ui/player.js)、[style.css](ui/style.css) 和 [desktop.rs](src/desktop.rs)。[界面核对说明](LAYOUT.md)列出了主要窗口的布局依据和 Windows 适配。Windows 不执行 SwiftUI、Metal 或 AppKit。系统字体、长音排版、网格采样、窗口合成及触控手感可能存在差异。

## 验证方式

运行[构建脚本](build.ps1)并指定 `-SelfTest`。可用以下命令分别复测默认、减少动态效果和禁用 WebGL 三种模式。每次测试会重写 `%TEMP%\Kotobuki-Smoke\results.json`，请依次等待测试结束。这些参数仅用于自检环境，不会更改系统设置。

```powershell
$exe = '.\target\dist\Kotobuki-Windows-x64.exe'
Start-Process -FilePath $exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait
Start-Process -FilePath $exe -ArgumentList '--self-test --reduce-motion' -WindowStyle Hidden -Wait
Start-Process -FilePath $exe -ArgumentList '--self-test --disable-webgl' -WindowStyle Hidden -Wait
```

[集成检查](tests/smoke.js) 记录展开过程中不同的纵向位置、队列透明度、正反向错开时间、歌词位置和迷你窗口尺寸。还会检查快速切歌、连续导航、打断退出、手动滚动后恢复跟随，以及 WebGL 背景九个采样点的 RGB 变化。自检在实际提交网格绘制后、浏览器合成前读取像素，避免读取已经清空的缓冲区。无 WebGL 时检查分层动画。减少动态效果时检查最终状态。

报告中的 `meshDraws` 为采样期间实际调用 WebGL 绘制网格的次数，`rgbDelta` 为前后两次采样 RGB 分量差的绝对值之和。`frames`、`sampleMs`、`medianMs` 和 `p95Ms` 描述隐藏自检窗口在采样期间的 requestAnimationFrame 回调。它们不能代表显示器实际输出的帧率，也未测量 macOS 帧时间。集成检查还会访问公开音乐服务，网络、地区及曲目授权会影响结果。
