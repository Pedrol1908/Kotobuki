# Kotobuki Windows 与可选文字 PV 组件

将压缩包解压至同一文件夹，再启动 `Kotobuki-Windows-x64.exe`。需要 Windows 10 或 11 x64 和 Microsoft Edge WebView2。此程序未做代码签名，建议先比对发布页上的 SHA-256。

在「设置 → 播放 → 歌词」中选择「文字 PV」和「原版模板」。播放有时间轴歌词的歌曲，点击底部封面进入沉浸播放。单击画面显示或隐藏控制，双击回到当前歌词开头。部分模板有高对比度闪烁，光敏用户请避免使用。将动画速度设为 0 或关闭 Windows 动画可按行显示静态画面。

`Kotobuki-TextPV.html` 可用浏览器独立打开，在本机离线预览模板、修改示例文字及查看许可。主程序只会加载摘要匹配的同版本组件，向隔离画布传递本句、前一句、时间、歌词计时类型、同时间同文重复序号和动效设置。组件没有音乐账户或网络接口。单独下载 EXE 可使用基础动效，亦可在歌词设置中主动下载校验本版本的组件。

## 许可

**PV Tool © 2026 DanteAlighieri13210914。文字 PV 组件及其模板、移植效果仅限非商业用途。** 完整条款见随附的 PVTool-LICENSE.txt、PVTool-NOTICE.txt 和 PVTool-COMMERCIAL.md，并内嵌于独立 HTML。商业许可须另行联系原作者。此组件单独分发，未嵌入播放器 EXE。Kotobuki 主程序许可见 LICENSE 和 NOTICES.txt。

## 源码核对

从 [MeloX](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460) 的 TextPVTemplateCatalog、TextPVPreferences 和简体中文本地化资源读取 18 套模板与 119 个图层。使用 Canvas 2D 实现 59 类效果，按原顺序合成。参考上游 TextPVLyricsView 的播放时钟、静态取样和模板帧率。参考 LyricParser、TextPVSeed 与 DeterministicRandom 计算基于歌词的随机序列。Windows 字体、合成、描边、部分粒子与运动轨迹和 SwiftUI 有差异。没有视频输入时不生成运动跟踪目标。

从 [Windows 仓库](https://github.com/Pedrol1908/Kotobuki) 的 Windows 目录运行 `python TextPV/build.py` 构建独立 HTML 并核对 SHA-256。修改组件、确认目录解析及绘制效果后，运行 `python TextPV/build.py --update` 更新摘要并重新构建 EXE。使用 `.\build.ps1 -TextPV -SelfTest` 进行集成验证和打包。
