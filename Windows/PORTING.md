# Windows 功能核对

核对对象为 [MeloX 0b5ee73](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460) 的 [README 功能列表](../README.upstream.md#功能) 以及桌面端、共享服务、音源与移动端歌词实现。按原顺序保留 166 个条目，供后续移植和回归使用。此表列出了功能范围和验证边界，不能用行数推断功能通过率。0.9.0 的播放队列、音量与预设见[音频移植说明](AUDIO.md)。0.8.0 的多歌词源、桌面窗口与通知见[歌词功能](LYRICS.md)。0.7.0 的本地曲库、离线解码和恢复另见[本地功能清单](LOCAL.md)。新版与旧版歌词对照见[动画核对](MOTION.md)。扫码登录、下载和分享见[功能与验证范围](ACCOUNT.md)，0.5.0 的文字 PV 见[独立组件与许可](TextPV/README.md)，自动混音见[BeatNet 验证](AUDIO.md#智能混音)。界面详见[桌面布局对照](LAYOUT.md)和[动效验证方法](MOTION.md)。

- **已实测** 表示至少验证了表中所列路径。实际测量值和范围以每行说明为准。
- **部分验证** 包括模拟数据测试，表示还有账号、服务、设备或交互没有覆盖。
- **替代实现** 和 **Windows 对应功能** 表示存在实现或范围差异。**Apple 专属** 条目不随 EXE 运行。
- Rust 文件位于 [src](src/)，前端位于 [ui](ui/)。集成测试见 [smoke.js](tests/smoke.js)。本版的实际结果随 GitHub Release 提供。
- 上游 `NeteaseDirectClient`、`NeteaseAPI`、`NeteaseSocialAPI` 和 `NeteaseListenTogetherAPI` 对应 [net.rs](src/net.rs)、[catalog.js](ui/catalog.js)、[social.js](ui/social.js)、[messages.js](ui/messages.js) 及 [together.js](ui/together.js)。构建时从 Swift 文件提取允许的接口路径，动态资源 ID 限于十进制。Windows 另有歌手列表兼容请求和音频指纹、登录、云盘上传等专用通道。

0.9.3 的 166 项中，49 项实测了表中所列路径，81 项仅部分验证，另有 10 项替代实现、9 项 Windows 对应功能和 17 项 Apple 专属功能。歌曲详情新增的三个分段目前使用模拟数据联检，因此该条改列为部分验证。模拟账号测试不会向网易云发起真实写入。

| 序号 | 上游功能 | 状态 | 主要实现 | 核对说明 |
| ---: | --- | --- | --- | --- |
| 1 | 一起听 | 部分验证 | together.js、player.js、net.rs | 模拟建房、邀请、加入、恢复、重连和退出，真实音频验证暂停、位置与队列同步。双账号待联测。 |
| 2 | 心动模式 | 部分验证 | catalog.js、social.js、player.js | 模拟手动和启动推荐、无效编号、等待一起听、手动换歌、切换账号及快照恢复。真实账号推荐仍待验。 |
| 3 | 听歌识曲 | 部分验证 | social.js、recognition-worklet.js、build.rs | 支持 3、6、9 秒和持续识别。用合成信号测试滑动窗口、停止、去重及音频指纹。真实麦克风、系统共享音频和识别命中待验。 |
| 4 | 私人漫游 | 部分验证 | catalog.js | 模拟探索模式请求与列表，实际推荐待验。 |
| 5 | 私人雷达 | 部分验证 | catalog.js | 优先取上游私人雷达区块中的首张歌单，其次使用收藏和推荐歌单。已测试模拟区块，真实账号待验。 |
| 6 | 相似歌曲 | 已实测 | catalog.js、player.js | 用歌曲 347230 实测相似曲目请求并收到结果。 |
| 7 | 相似歌曲自动播放 | 部分验证 | catalog.js、player.js | 已验证推荐接口。自动延长队列时检查曲目重复和请求时序，仍需长时间连续播放验证。 |
| 8 | 个性化首页推荐 | 部分验证 | catalog.js | 按上游十类推荐解析区块，模拟验证顺序、去重与回退。登录后的实际下发内容待验。 |
| 9 | 编辑推荐 | 已实测 | catalog.js | 对照 DesktopDiscoveryView 的编辑推荐和最新节目，在广播页验证公开接口。 |
| 10 | 每日推荐 | 部分验证 | catalog.js | 模拟每日推荐响应和歌曲列表，实际账号内容待验。 |
| 11 | 推荐歌单 | 已实测 | catalog.js | 自检读取在线推荐和精品歌单。 |
| 12 | 精品歌单 | 已实测 | catalog.js | 自检读取在线推荐和精品歌单。 |
| 13 | 分类歌单 | 已实测 | catalog.js | 实测华语分类首页、第二页及返回入口。 |
| 14 | 排行榜 | 部分验证 | catalog.js | 读取榜单、歌手、新碟和新歌列表。热歌榜通过排行榜进入。 |
| 15 | 热歌榜 | 部分验证 | catalog.js | 读取榜单、歌手、新碟和新歌列表。热歌榜通过排行榜进入。 |
| 16 | 热门歌手 | 部分验证 | catalog.js | 读取榜单、歌手、新碟和新歌列表。热歌榜通过排行榜进入。 |
| 17 | 新碟上架 | 部分验证 | catalog.js | 读取榜单、歌手、新碟和新歌列表。热歌榜通过排行榜进入。 |
| 18 | 新歌速递 | 部分验证 | catalog.js | 读取榜单、歌手、新碟和新歌列表。热歌榜通过排行榜进入。 |
| 19 | 个性化新歌推荐 | 部分验证 | catalog.js | 按音乐地区请求个性化新歌，游客实测取得 12 首，账号个性化待验。 |
| 20 | 近期云村热播 | 部分验证 | catalog.js | 解析近期云村热播或 STYLE_RCMD，缺少时选取全部地区前 12 首。回退分段已通过模拟数据检查。 |
| 21 | 地区热门歌曲 | 部分验证 | catalog.js | 解析最近的热门歌曲，回退时按地区取 12 首。全部地区与热播共用一次请求，验证过模拟分段。 |
| 22 | 喜爱歌曲漫游 | 部分验证 | catalog.js | 提取对应推荐区块，缺少时登录用户走 EXPLORE。用模拟数据验证，真实账号待验。 |
| 23 | 喜爱歌曲推荐 | 部分验证 | catalog.js | 提取喜爱歌曲推荐，缺少时从第一首收藏歌曲取相似歌曲。已验证模拟请求，真实账号待验。 |
| 24 | 个人歌单 | 部分验证 | catalog.js、social.js | 模拟分页、保护首个收藏歌单、顺序冲突和空响应复查。真实写入待验。 |
| 25 | 已听播客推荐 | 部分验证 | catalog.js | 解析 VOICELIST_RCMD 和 djProgram。模拟区块已通过，缺少时展示公开推荐节目，真实账号内容待验。 |
| 26 | 搜索联想与输入补全 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。验证关闭联想后输入不再发请求。 |
| 27 | 歌曲搜索 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。 |
| 28 | 专辑搜索 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。 |
| 29 | 歌手搜索 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。 |
| 30 | 歌单搜索 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。 |
| 31 | 播客搜索 | 已实测 | app.js、catalog.js | 真实联想和五类主搜索结果。 |
| 32 | 歌曲详情 | 部分验证 | song.js、catalog.js | 在线实测歌曲信息和评论接口。模拟剪贴板歌曲链接、相似歌曲、歌词定位和评论分段。真实系统剪贴板未读取。 |
| 33 | 歌单详情 | 已实测 | catalog.js | 读取歌曲、歌单、专辑、歌手和曲目列表。 |
| 34 | 专辑详情 | 已实测 | catalog.js | 读取歌曲、歌单、专辑、歌手和曲目列表。 |
| 35 | 歌手详情 | 已实测 | catalog.js | 读取歌曲、歌单、专辑、歌手和曲目列表。 |
| 36 | 歌手关注与已关注歌手音乐库 | 部分验证 | catalog.js、social.js | 模拟关注、取消关注和歌手列表，实际关注待验。 |
| 37 | 歌曲百科 | 已实测 | social.js | 在线获取百科、评论与楼层回复。百科为文本摘要。 |
| 38 | 歌曲评论 | 已实测 | social.js | 在线获取百科、评论与楼层回复。百科为文本摘要。 |
| 39 | 评论回复 | 已实测 | social.js | 在线获取百科、评论与楼层回复。百科为文本摘要。 |
| 40 | 精选播客 | 已实测 | catalog.js | 广播页推荐列表。 |
| 41 | 个性化播客推荐 | 部分验证 | catalog.js | 实测推荐节目，模拟已听播客推荐分区。真实账号个性化待验。 |
| 42 | 播客节目推荐 | 已实测 | catalog.js | 广播页实际读取推荐节目并展示最新节目列表。 |
| 43 | 播客分类浏览 | 已实测 | catalog.js | 获取播客分类、详情和节目列表。 |
| 44 | 播客详情 | 已实测 | catalog.js | 获取播客分类、详情和节目列表。 |
| 45 | 播客节目列表 | 已实测 | catalog.js | 获取播客分类、详情和节目列表。 |
| 46 | 播客节目详情 | 已实测 | catalog.js | 按上游节目元数据展示封面、主持人、来源、发布日期、时长、互动数据和可选中的简介。已验证节目详情和播放入口。 |
| 47 | 播客节目搜索 | 已实测 | catalog.js | 测试在当前页按节目名筛选和清空恢复。另支持播客名和简介，跨播客查询受服务端结果限制。 |
| 48 | 播客订阅 | 部分验证 | catalog.js、social.js | 模拟订阅、退订和订阅列表。实际账号待验。 |
| 49 | 播客节目播放 | 已实测 | catalog.js、player.js | 实测公开节目 mainSong 解析、流式解码和播放进度。付费节目和地区授权待验。 |
| 50 | 网易云官方网页登录 | 部分验证 | net/login.rs、desktop/signin.rs、login.js | 联测版完成手机扫码授权、保存会话和显示昵称。测试覆盖过期、8821、验证重试、内嵌官网加载、模拟短信控件和取消。真实短信及官网接续授权待验。 |
| 51 | 个人主页 | 部分验证 | social.js | 模拟个人资料、关注数和歌单列表。真实账号待验。 |
| 52 | 歌曲收藏 | 部分验证 | social.js | 模拟收藏请求与本地状态变化，实测页面显示。真实操作待验。 |
| 53 | 歌单收藏 | 部分验证 | social.js、catalog.js | 模拟收藏及取消收藏请求和列表。真实账号写入待验。 |
| 54 | 专辑收藏 | 部分验证 | social.js、catalog.js | 模拟收藏及取消收藏请求和列表。真实账号写入待验。 |
| 55 | 新建公开与私密歌单 | 部分验证 | social.js | 模拟创建、缺少返回编号、删除与收藏歌单保护。真实写入待验。 |
| 56 | 删除自建歌单 | 部分验证 | social.js | 模拟创建、缺少返回编号、删除与收藏歌单保护。真实写入待验。 |
| 57 | 添加歌曲到歌单 | 部分验证 | social.js、catalog.js | 模拟增删歌曲、512 重试、远端顺序冲突和重新排序。真实写入待验。 |
| 58 | 从自建歌单移除歌曲 | 部分验证 | social.js、catalog.js | 模拟增删歌曲、512 重试、远端顺序冲突和重新排序。真实写入待验。 |
| 59 | 播放历史 | 部分验证 | player.js、catalog.js | 本机播放快照读写已测，模拟云端最近记录和失效条目。 |
| 60 | 网易云播放记录同步 | 部分验证 | player.js、net.rs | 模拟播放起始、来源与有效时长，同步默认关闭。真实上报及服务端统计待验。 |
| 61 | 网易云听歌时长同步 | 部分验证 | player.js、net.rs | 模拟播放起始、来源与有效时长，同步默认关闭。真实上报及服务端统计待验。 |
| 62 | 音乐云盘 | 部分验证 | catalog.js | 模拟云盘列表、歌曲和容量，检查未登录提示。实际账号待验。 |
| 63 | 云盘歌曲上传 | 部分验证 | library/cloud.rs | Rust 测试读取临时文件，模拟秒传、独立 NOS 传输、元数据及发布。未上传真实歌曲。 |
| 64 | 云盘歌曲删除 | 部分验证 | catalog.js | 模拟确认和取消，检查云盘编号和请求体。未操作真实云盘。 |
| 65 | 网易云私信 | 部分验证 | messages.js、social.js | 模拟双栏、未读、时间顺序、旧消息分页和切换会话。未收发真实消息或发布动态。 |
| 66 | 私信联系人 | 部分验证 | messages.js、social.js | 模拟关注列表分页、备注搜索与去重。未收发真实消息或发布动态。 |
| 67 | 私信文本消息 | 部分验证 | messages.js、social.js | 模拟文本发送、输入控件和防重复提交。未收发真实消息或发布动态。 |
| 68 | 内容分享到私信 | 部分验证 | messages.js、social.js | 模拟分享歌曲给多名联系人和资源卡片。未收发真实消息或发布动态。 |
| 69 | 转发到动态 | 部分验证 | messages.js、social.js | 模拟歌单动态参数与专辑限制。未收发真实消息或发布动态。 |
| 70 | 系统分享 | 替代实现 | social.js | 调用系统分享接口，不支持时复制链接。 |
| 71 | 标准音质 | 已实测 | player.js、net.rs | 真实在线试听解码，未登录时按曲目授权返回片段。 |
| 72 | 高品质音质 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 73 | 无损音质 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 74 | Hi-Res 音质 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 75 | 高清环绕声 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 76 | 沉浸环绕声 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 77 | 超清母带 | 部分验证 | player.js | 七档音质可选。最终返回值、试听长度、解码与多声道效果取决于授权、设备与 WebView2。 |
| 78 | 迷你播放器 | 已实测 | desktop.rs、style.css | 已测置顶紧凑条、大封面、下方歌词或队列和尺寸恢复。多屏切换仍需实机验证。 |
| 79 | 竖屏播放器 | 替代实现 | desktop.rs、style.css | 置顶缩小窗口及响应式横竖布局。 |
| 80 | 横屏播放器 | 替代实现 | desktop.rs、style.css | 置顶缩小窗口及响应式横竖布局。 |
| 81 | 播放队列 | 已实测 | player.js | 历史含当前歌曲，待播从下一首开始。三处队列尺寸、分区清除、保护当前项和暂停进度均已检查。 |
| 82 | 添加到播放队列 | 已实测 | player.js | 插队后重读快照，重复曲目独立保留，关闭随机后恢复相对位置。 |
| 83 | 播放队列排序 | 已实测 | player.js | 派发拖动事件，检查跨区重排和移动当前项时的游标及音频对象。触控板手感待验。 |
| 84 | 随机播放 | 已实测 | player.js、app.js | 本地重复曲目打乱、插队、删除、快照读回及恢复原顺序。在线个性化排序需账号联测。 |
| 85 | 列表循环 | 已实测 | player.js | 本地曲目自动切换路径从队尾返回首曲。 |
| 86 | 单曲循环 | 已实测 | player.js | 本地曲目自动切换路径重播本曲，混音器不预载下一首。 |
| 87 | 播放进度控制 | 已实测 | player.js、server.rs | 验证本地、线上跳转和越界 Range。 |
| 88 | 系统音量控制 | 部分验证 | playback-controls.js、desktop.rs | 用模拟音量端点验证最后一次拖动生效、静音恢复和隐藏。自检禁止修改真实系统音量。外设音量键和驱动兼容性待验。 |
| 89 | 独立音量控制 | 已实测 | playback-controls.js、player.js | 验证两处音量条同步、独立静音、恢复 41% 时的 Web Audio 主增益。未测音箱输出。 |
| 90 | 后台播放 | 部分验证 | desktop.rs、player.js | Windows 默认设备音量、Web Audio 音量、媒体会话和设备变更事件。锁屏显示、耳机和不同驱动待实机联测。 |
| 91 | 锁屏播放信息 | 部分验证 | desktop.rs、player.js | Windows 默认设备音量、Web Audio 音量、媒体会话和设备变更事件。锁屏显示、耳机和不同驱动待实机联测。 |
| 92 | 系统媒体控制 | 部分验证 | desktop.rs、player.js | Windows 默认设备音量、Web Audio 音量、媒体会话和设备变更事件。锁屏显示、耳机和不同驱动待实机联测。 |
| 93 | 耳机与音频路由处理 | 部分验证 | desktop.rs、player.js | Windows 默认设备音量、Web Audio 音量、媒体会话和设备变更事件。锁屏显示、耳机和不同驱动待实机联测。 |
| 94 | 播放状态恢复 | 部分验证 | app.js、player.js、server.rs | 保存、读回并重建随机队列，保留当前曲目和重复项。测试播放页记忆、定时暂停和进度快照，冷启动后的账号授权仍待核验。 |
| 95 | 智能自动混音 | 部分验证 | src/beatnet、beatnet.js、mix-plan.js、automix.js | 上游 BeatNet 权重、整曲分段、评分与双轨控制已接入。[实测](AUDIO.md)覆盖合成音频、两种过渡、交接、暂停和打断。真实曲库与 Mac 双机听感待验。 |
| 96 | 固定交叉淡化 | 已实测 | automix.js、mix-plan.js | 真实双轨播放，验证 3 秒淡化期间跳转、保留当前音轨、交接后保留新轨和取消预载。 |
| 97 | 歌曲速度匹配 | 部分验证 | automix.js、mix-plan.js | 验证 120 和 126 BPM 的速度匹配、变速积分反解与播放速度恢复。实际保调听感待验。 |
| 98 | 10 段图形均衡器 | 已实测 | equalizer.js、automix.js | 十段峰值滤波及前置增益。离线渲染 1 kHz 正弦，实测旁路、单段提升、前置衰减。尚未完成全频及设备测量。 |
| 99 | 均衡器预设 | 已实测 | build.rs、equalizer.js | 从上游 Swift 提取 15 套预设，逐一应用。验证自定义小数增益、保存、关闭与旧版本迁移。 |
| 100 | 流动光影背景 | 替代实现 | backdrop.js、style.css | 提取封面九宫格配色、13 个运动通道和光影叠加。实测时间跳转、重播一致性、强度变化与节电画质。WebGL 插值有别于 MeshGradient。 |
| 101 | 模糊封面背景 | 替代实现 | backdrop.js、style.css | 验证切换至模糊封面会停止动态背景。模糊与色彩由浏览器合成。 |
| 102 | 重拍暗角 | 部分验证 | beatnet.js、backdrop.js、style.css | 按上游模型和起音联合触发，检查脉冲和径向渐变，实际曲目视觉同步待验。 |
| 103 | 播放器屏幕常亮 | 替代实现 | player.js、desktop.rs | 按关闭、播放器常亮和歌词页常亮控制 Windows 显示请求。已测状态判断，整机休眠和外接屏联测待完成。 |
| 104 | 歌曲下载 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 自检样本经过三并发下载队列、索引和离线播放。实际账号授权与会员音质待验。 |
| 105 | 歌曲多选下载 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 自检样本经过三并发下载队列、索引和离线播放。实际账号授权与会员音质待验。 |
| 106 | 歌单批量下载 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 共用整页和多选下载队列。隔离样本已测，未下载真实整张列表。 |
| 107 | 专辑批量下载 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 共用整页和多选下载队列。隔离样本已测，未下载真实整张列表。 |
| 108 | 排行榜批量下载 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 共用整页和多选下载队列。隔离样本已测，未下载真实整张列表。 |
| 109 | 多档下载音质 | 部分验证 | library/transfers.rs、downloads.js、catalog.js | 自检样本经过三并发下载队列、索引和离线播放。实际账号授权与会员音质待验。 |
| 110 | 离线播放 | 已实测 | library.rs、library/decode.rs、server.rs | 本地 WAV、FLAC、AIFF、ALAC、WavPack、APE 及包内 WAV 的隔离样本播放。APE 为静音样本。[限制](LOCAL.md) |
| 111 | 按播放次数自动缓存 | 部分验证 | player.js、downloads.js | 模拟超过阈值的缓存请求，验证独立音质和文件写入。线上权限待验。 |
| 112 | 下载任务管理 | 已实测 | library/transfers.rs、downloads.js | 用隔离音频验证并发、字节进度、取消、重试和旧请求失效。任务状态不跨重启。 |
| 113 | 本地下载管理 | 已实测 | library/transfers.rs、downloads.js | 实测修复失效条目、索引写入失败回滚和清理隔离样本。未清空用户下载。 |
| 114 | LRC 逐行歌词 | 已实测 | player.js | 多时间戳 LRC、YRC、译文对齐，逐行时间可生成估算字级时间。 |
| 115 | YRC 官方逐字歌词 | 已实测 | player.js | 多时间戳 LRC、YRC、译文对齐，逐行时间可生成估算字级时间。 |
| 116 | 伪逐字歌词 | 已实测 | player.js | 多时间戳 LRC、YRC、译文对齐，逐行时间可生成估算字级时间。 |
| 117 | 翻译歌词 | 已实测 | player.js | 多时间戳 LRC、YRC、译文对齐，逐行时间可生成估算字级时间。 |
| 118 | 罗马音歌词 | 已实测 | player.js、style.css | 验证 TTML 罗马音及从天际切回流动歌词后的显示。 |
| 119 | Apple Music 样式歌词 | 已实测 | motion.js、player.js、style.css | 分别测试新版 35% 定位、对唱与伴唱、逐行弹簧及旧版封面中心定位、长音和恢复跟随。 |
| 120 | EVA 样式歌词 | 部分验证 | eva.js、lyric-stage.js | 四类 14 种版式、思源宋体、译文及下句双击定位。Windows 字形与缩放边界不同。 |
| 121 | 文字 PV 歌词 | 部分验证 | TextPV、pv-host.js、pv.rs | 可选非商用组件读取原始 18 套模板并验证 18 套的像素变化。部分合成与轨迹有差异。纯 EXE 内置 18 种 CSS 基础动效。 |
| 122 | 全屏天际歌词 | 部分验证 | lyric-stage.js、backdrop.js | 居中、下句预览、封面取色、环境文字和漂移。实测末句、切换和减少动画，随机位置与原生合成有差异。 |
| 123 | 逐字歌词高光 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 124 | 按词抬升 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 125 | 按字抬升 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 126 | 逐字歌词辉光 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 127 | 长音膨胀 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 128 | 前奏与间奏倒计时 | 部分验证 | motion.js、player.js、style.css | 按时间渲染高光、抬升、辉光、长音和间奏倒计时，未逐帧匹配 Apple 渲染。 |
| 129 | 歌词跳转 | 部分验证 | player.js | 点击定位、右键复制、自动跟随和提前量。验证本地、线上播放进度与歌词。 |
| 130 | 歌词分享 | 部分验证 | lyric-share.js、player.js | 长按、连续选段、150 字上限、替换与复制已测。Web Share 或复制回退，真实外发待验。 |
| 131 | 歌词自动跟随 | 部分验证 | player.js | 点击定位、右键复制、自动跟随和提前量。验证本地、线上播放进度与歌词。 |
| 132 | 歌词提前量 | 部分验证 | player.js | 点击定位、右键复制、自动跟随和提前量。验证本地、线上播放进度与歌词。 |
| 133 | 悬浮窗歌词 | 替代实现 | desktop/floating.rs、floating.js | 在第二个 WebView2 窗口核对尺寸、样式、主行、翻译和下一句。锁定后的真实鼠标穿透、多屏位置恢复待验。 |
| 134 | 画中画歌词控制 | 替代实现 | floating.js、player.js | Windows 置顶悬浮窗提供播放、暂停、上下一首、打开主界面、锁定和关闭。已用音频和双窗口测试控件，未使用 Apple 画中画服务。 |
| 135 | 系统播放信息歌词 | 替代实现 | player.js | 可选择在标题和媒体元数据中显示歌词。系统播放面板的展示由 WebView2 和 Windows 决定。 |
| 136 | 通知歌词 | 替代实现 | lyric-extras.js | 已模拟验证前后台、去重、封面、当前行、翻译、下句及撤回。真实通知需要系统和 WebView2 许可。 |
| 137 | 实时活动歌词 | Apple 专属 | 上游 Apple 工程 | 保留原平台源码。没有在 Windows 上创建 Apple 原生活动、灵动岛、iOS 或 iPadOS 运行环境。 |
| 138 | 灵动岛歌词 | Apple 专属 | 上游 Apple 工程 | 保留原平台源码。没有在 Windows 上创建 Apple 原生活动、灵动岛、iOS 或 iPadOS 运行环境。 |
| 139 | iPhone 原生界面 | Apple 专属 | 上游 Apple 工程 | 保留原平台源码。没有在 Windows 上创建 Apple 原生活动、灵动岛、iOS 或 iPadOS 运行环境。 |
| 140 | iPad 原生界面 | Apple 专属 | 上游 Apple 工程 | 保留原平台源码。没有在 Windows 上创建 Apple 原生活动、灵动岛、iOS 或 iPadOS 运行环境。 |
| 141 | Mac 原生侧边栏与多栏界面 | Windows 对应功能 | desktop.rs、ui/ | 按上游分栏和播放控制尺寸重排。[实测项目和适配差异](LAYOUT.md)列出覆盖范围。桌面歌词、多屏和部分硬件按键仍需实机联测。 |
| 142 | Mac 常驻底部播放器 | Windows 对应功能 | desktop.rs、ui/ | 按上游分栏和播放控制尺寸重排。[实测项目和适配差异](LAYOUT.md)列出覆盖范围。桌面歌词、多屏和部分硬件按键仍需实机联测。 |
| 143 | Mac 沉浸式播放器 | Windows 对应功能 | desktop.rs、ui/ | 按上游分栏和播放控制尺寸重排。[实测项目和适配差异](LAYOUT.md)列出覆盖范围。桌面歌词、多屏和部分硬件按键仍需实机联测。 |
| 144 | Mac 歌词与播放队列侧栏 | Windows 对应功能 | desktop.rs、ui/ | 按上游分栏和播放控制尺寸重排。[实测项目和适配差异](LAYOUT.md)列出覆盖范围。桌面歌词、多屏和部分硬件按键仍需实机联测。 |
| 145 | Mac 桌面歌词与迷你播放器 | Windows 对应功能 | desktop/floating.rs、desktop.rs、floating.js | 置顶独立悬浮窗可调大小及锁定，迷你播放器有紧凑条和大封面。已用真实窗口核对控件和歌词同步，仍需物理多屏和不同 DPI 联测。 |
| 146 | Mac 键盘与系统媒体控制 | Windows 对应功能 | desktop.rs、ui/ | 按上游分栏和播放控制尺寸重排。[实测项目和适配差异](LAYOUT.md)列出覆盖范围。桌面歌词、多屏和部分硬件按键仍需实机联测。 |
| 147 | Apple Silicon 与 Intel 原生构建 | Apple 专属 | 上游 Apple 工程 | 本次构建面向 Windows x64。 |
| 148 | 浅色与深色主题 | 已实测 | app.js、style.css | 深色及浅色主页与设置，也可跟随系统。 |
| 149 | 自定义首页 | Windows 对应功能 | social.js、app.js | 可切换主页内容、调整顺序和显示或隐藏侧栏音乐库入口。 |
| 150 | 自定义标签栏 | Windows 对应功能 | social.js、app.js | 可切换主页内容、调整顺序和显示或隐藏侧栏音乐库入口。 |
| 151 | 自定义音乐库 | Windows 对应功能 | social.js、app.js | 可切换主页内容、调整顺序和显示或隐藏侧栏音乐库入口。 |
| 152 | 首次启动引导 | 已实测 | social.js、app.js | 自检完整操作欢迎、播放偏好、跳过登录和开始使用。 |
| 153 | 自动检查更新 | 部分验证 | social.js、server.rs | 实测查询 GitHub Windows 发行版，比较版本号，受 API 限流影响。未验证真实冷启动自动提示。 |
| 154 | 更新日志 | 部分验证 | social.js、server.rs | 实测从 GitHub 读取版本说明，外部浏览器跳转待验。 |
| 155 | Apple Watch 独立登录 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 156 | Apple Watch 与 iPhone 账号同步 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 157 | Apple Watch 歌曲搜索 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 158 | Apple Watch 每日推荐 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 159 | Apple Watch 歌单浏览 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 160 | Apple Watch 独立播放 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 161 | Apple Watch 播放队列 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 162 | Apple Watch 播放模式 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 163 | Apple Watch 播放状态恢复 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 164 | Apple Watch 逐字歌词 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 165 | Apple Watch 翻译歌词 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
| 166 | Apple Watch 罗马音歌词 | Apple 专属 | MeloXWatch/ | 原 watchOS 工程保留。未提供 Windows 与 Apple Watch 配对、账号同步或手表端安装包。 |
