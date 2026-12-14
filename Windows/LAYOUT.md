# Kotobuki 0.9.3 桌面布局核对

以 [MeloXDesktop 的 0b5ee73 版](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460/MeloXDesktop) 为依据。对照[主页](https://melox.luoxe.cn/mac/home.png)、[播放页](https://melox.luoxe.cn/mac/immersive-player.png)、[歌单](https://melox.luoxe.cn/mac/playlist.png)、[队列](https://melox.luoxe.cn/mac/queue.png)、[歌词侧栏](https://melox.luoxe.cn/mac/lyrics-pane.png)和[账户](https://melox.luoxe.cn/mac/account.png)检查主要位置。官网示例和仓库有出入时取该提交的 Swift 代码及[中文资源](../MeloXLocalization/zh-Hans.lproj/Localizable.strings)，因此侧栏也列出收藏专辑、关注歌手和本地音乐。

下表为逻辑尺寸。Mac 截图按 2 倍缩放换算。Windows 以 WebView2 视口为准，截图像素数受显示器缩放比例影响。

| 区域 | 上游依据 | Windows 布局 |
| --- | --- | --- |
| 窗口和左栏 | [主窗口](../MeloXDesktop/App/DesktopMainWindowConfiguration.swift)、[侧栏](../MeloXDesktop/Features/Sidebar/DesktopSidebar.swift) | 常规初始尺寸为 1272 × 600，受屏幕工作区限制。左栏距左、上、下边缘各 8，宽 199。账户固定在底部。 |
| 主页 | [主页](../MeloXDesktop/Features/Home/DesktopHomeView.swift)、[快捷入口](../MeloXDesktop/Features/Home/DesktopHomeQuickActionsView.swift) | 内容左右各留 52。快捷卡片比例 3∶4，最小宽 200，间隔 20。980 × 592 下第一张从 (259, 201) 开始，三张宽度均为 209。1272 × 600 可见四张。普通媒体卡片最小宽 145，间隔 24。 |
| 搜索、新发现和广播 | [搜索](../MeloXDesktop/Features/Search/DesktopSearchView.swift)、[发现](../MeloXDesktop/Features/Explore/DesktopDiscoveryView.swift) | 标题栏搜索和音源菜单、居中结果分段控件。新发现先列 12 首新歌，再显示榜单及歌手。广播顶部为横向分类，下方依次展示编辑推荐和最新节目。 |
| 登录 | [登录面板](../MeloXShared/Account/NeteaseAccountSignInView.swift) | 常规尺寸 680 × 620，窄窗按可用空间缩小。二维码边长 224，四周各留 16。标题居中，顶部可取消，底部切换官网。 |
| 歌单与专辑 | [详情组件](../MeloXDesktop/Features/Detail)、[曲目行](../MeloXDesktop/Shared/DesktopTrackRow.swift) | 980 × 678 下，封面位于 (249, 86)，宽高各 278。右侧信息区间隔 34。默认曲目行高 54，封面 42，隐藏封面后行高 46。 |
| 歌曲 | [单曲详情](../MeloXDesktop/Features/Detail/DesktopSongDetailView.swift) | 在线歌曲详情包含标题和封面、最大宽 420 的三段切换、相似歌曲、可点按的歌词及评论。 |
| 通用偏好 | [设置](../MeloXDesktop/Features/Settings/DesktopSettingsView.swift) | 外观分段、封面和播放量开关、新碟地区、识曲来源与时长、42 像素账户头像和启动选项。保留 Windows 使用引导入口，尚未提供完整多语言切换。 |
| 底部播放器 | [播放条参数](../MeloXDesktop/Features/Player/BottomBar/DesktopBottomPlayerMetrics.swift) | 有曲目时在可用内容区居中，最大 700 × 54，底部留 10。悬停或聚焦可展开进度与音量。 |
| 沉浸播放器 | [分栏计算](../MeloXDesktop/Features/Player/DesktopNowPlayingLayout.swift)、[左侧控件](../MeloXDesktop/Features/Player/DesktopNowPlayingPlayerColumn.swift) | 980 × 592 下封面中心为 (245, 201)，暂停宽 214，播放约 289。左侧下方依次为曲目信息、进度和控制。右栏从窗口中线开始，歌词区域从 y = 88 开始。 |
| 歌词和队列 | [歌词排版](../MeloXDesktop/Core/Lyrics/AppleMusicLyricsTypographyProfile.swift)、[侧栏](../MeloXDesktop/Features/Player/DesktopPlayerSidePanel.swift) | [新版歌词](../MeloXShared/LyricsRenderer/MelismaLyricsSurface.swift)当前行中心位于歌词区 35%，默认 27 号字。旧版跟随封面中心，字号随歌词栏宽度和偏好调整。普通窗口右侧栏宽 258，优先扩展窗口并避开屏幕边缘，收起时撤销增加的宽度。 |
| 全屏歌词 | [EVA](../MeloX/Features/Player/Lyrics/EVA)、[天际](../MeloX/Features/Player/Lyrics/Skyline)、[文字 PV](../MeloX/Features/Player/TextPV) | 三种特殊模式使用上游移动端的排版和桌面端的播放器控制。EVA 留出顶部和底部控制区域，收起后按整窗排版。天际预览按当前句和下一句的实测高度定位。文字 PV 在独立的全窗画布中合成。 |
| 悬浮歌词 | [窗口参数](../MeloXDesktop/Features/Player/DesktopFloatingLyricsWindowConfiguration.swift)、[歌词布局](../MeloXDesktop/Features/Player/DesktopFloatingLyricsWindow.swift) | 透明置顶窗口初始 420 × 96，最小 300 × 72。随内容增高。右上 6 个 24 × 24 控件，间隔 8，边距 10。锁定时保留工具栏交互。[悬浮窗使用说明](LYRICS.md) |
| 三处队列 | [队列布局](../MeloXDesktop/Features/Player/Queue/DesktopQueueMetrics.swift)、[队列视图](../MeloXDesktop/Features/Player/Queue/DesktopQueueView.swift) | 历史和继续播放标题均高 44。沉浸页在 48 高的窗口栏下留 38，侧栏顶部留 7。两处按钮高 38，封面宽 34。迷你队列顶部留 14，按钮高 32，封面宽 38。底部渐隐分别高 72、72 和 48。 |
| 播放与歌词偏好 | [DesktopSettingsView](../MeloXDesktop/Features/Settings/DesktopSettingsView.swift)、[歌词设置](../MeloXDesktop/Features/Settings/Lyrics/) | 播放、歌词两段共宽 180。排版、内容、交互、动画和扩展五段共宽 520。播放页依次为音质与控制、空间音频、正在播放、均衡器和自动混音。均衡器每列宽 58，列间距 12，滑杆长 78。末尾附 Windows 设备选项。 |
| 定时关闭 | [DesktopSleepTimerView](../MeloXDesktop/Features/Player/DesktopSleepTimerView.swift) | 面板宽 360，内边距 28，按钮纵向间隔 18。设置后再次打开显示停止时间和取消按钮。 |
| 迷你窗口 | [迷你播放器](../MeloXDesktop/Features/Player/DesktopMiniPlayerWindow.swift) | 置顶紧凑条 320 × 145，大封面 320 × 320。鼠标移入显示控制按钮。歌词或队列在下方展开，最多增加 600，并受显示器工作区高度限制。 |
| 引导、账户和设置 | [引导](../MeloXDesktop/Features/Onboarding/DesktopOnboardingDialog.swift)、[账户](../MeloXDesktop/Features/Account)、[设置](../MeloXDesktop/Features/Settings/DesktopSettingsView.swift) | 欢迎、偏好、账户共三步，最大 760 × 650。账户面板最大 500 × 600。设置宽 650，共六个标签，随所选内容调整高度。 |
| 本地音乐库 | [DesktopLocalLibraryView](../MeloXDesktop/Features/Library/Local/DesktopLocalLibraryView.swift) | 标题 32，水平留白 34。歌手、专辑、歌曲分段控件宽 180。三栏浏览器高 180，窄屏或矮屏会压缩。封面墙最小宽度分 110、150、205、280 四档，横向间距 24，纵向 25。底部状态栏高 36。[曲库使用与限制](LOCAL.md) |
| 一起听 | [DesktopListenTogetherView](../MeloXDesktop/Features/ListenTogether/DesktopListenTogetherView.swift) | 窗口 620 × 620，标题字号 28、内边距 26。房间信息内边距 28，歌曲封面 72，头像 40。邀请框在两到四行之间调整。小屏幕限制高度并滚动内容。 |
| 私信和联系人 | [DesktopMessagesView](../MeloXDesktop/Features/Messages/DesktopMessagesView.swift) | 对话列表默认宽 330，可在 270 到 410 之间拖动，受聊天区剩余宽度限制。对话头像 44，当前联系人头像 38，标题栏高 64。发起私信窗口最大 480 × 600。窄窗口改成单栏。 |
| 分享歌词 | [歌词分享](../MeloX/Features/Player/Lyrics/Sharing) | 参考移动端选段逻辑。在桌面窗口保留键盘、滚动、复制和系统分享。 |

## 窗口和卡片圆角

主窗口参照官网双倍图取约 26 个逻辑像素的圆角半径，迷你窗口取 16。Windows 自绘窗口通过 [SetWindowRgn](src/desktop/corners.rs) 裁剪实际显示区域，按 DPI 和尺寸更新，最大化时取消裁剪。WebView2 内容截图不包含系统窗框，测试会额外读取真实窗口区域，检查四角、四边中点和中心。不同显示器上边缘的抗锯齿与 macOS 会有差异。

主页快捷卡片采用上游的 15 点圆角和悬停放大系数 1.012。滚动区预留放大与阴影空间，保持首张卡片起点和分页宽度。支持 CSS `corner-shape` 的 WebView2 使用超椭圆曲线。

## 复测

按 [构建说明](../README.md#从源码构建)运行自检。查看 `%TEMP%\Kotobuki-Smoke\results.json` 中的 `layout` 和 `motion`。测试过的界面会以 PNG 保存到同一临时目录，每一轮会刷新文件。测试使用独立资料目录和静音输出，账户、一起听和私信使用模拟资料。网页控件通过实际边界及点击命中测试检查。动画测试详见 [MOTION.md](MOTION.md)。

## 平台差异

- 主窗口以 Win32 和 WebView2 绘制，使用 Windows 字体、SVG 图标和背景模糊。字形、玻璃质感、阴影、窗角和文字换行会有差别。未在 Mac 和 Windows 上同步录制并逐帧对照。
- Windows 保留小屏布局。窗口较窄时侧栏收为图标，沉浸播放器改为上下排列。最大化时右侧栏使用窗口已有空间。迷你模式在原窗口和置顶窗口尺寸间切换，红色按钮返回主窗口，绿色按钮切换封面布局。
- 首屏推荐、封面、会员标识、账号内容会随登录和服务返回变化。已有的主题和首页偏好继续生效。Windows 特有的文件选择、系统音量、登录及设备设置保留对应操作。
- 自动检查没有覆盖每个系统菜单、真实账号写入、多显示器拖拽、实际麦克风或外设交互。其他功能请查阅 [166 项移植清单](PORTING.md)。
