# Windows 0.4.0 音频移植说明

对照版本为 [MeloX 0b5ee73](https://github.com/youshen2/MeloX/tree/0b5ee73a9d0adfc4e35620059c90db033efa0460)。按 Ctrl + 逗号打开设置，在「播放」末尾选择过渡模式。队列中的「自动过渡」可以关闭或恢复上次选择的模式。首次使用默认关闭。

## 智能过渡

- 选择两首可完整播放的歌曲，关闭单曲循环，选择「智能过渡」。BeatNet 在本机分析当前和下一首。可选 4、8、16 小节的过渡长度以及上一首提前结束的小节数。「更多过渡设置」可调整提前预载时间、节奏匹配上限、置信度和淡化曲线。
- 「BeatNet 节拍分析 → 查看详情」显示当前歌曲的节拍、重拍、特征、置信度、暗角强度与计划切入位置。可在此清除内存缓存并重新分析。启用「节拍暗角」后，模型与起音同时达到阈值时触发动画。播放器遵循系统减少动态效果的设置。
- 流媒体分析需要额外读取已获播放权限的完整音频。可关闭「分析流媒体歌曲」以限制流量。试听片段保持顺序播放。文件超过 160 MiB、时长超过 30 分钟或无法解码时停止分析。分析失败或置信度不足时，按设置采用固定淡化、3 秒短淡化或正常播放。若下首音源不可用或预载未及时完成，继续按原队列切歌。
- Windows 使用 Web Audio 解码及重采样，再由随机会话路径下的本机回环服务接收单声道 PCM。原始音频不会提交给外部分析服务。每段最多 705,600 个 Float32 采样点。Rust 检查请求头、采样长度和数值，串行执行推理。切歌和更改配置会取消后续分段任务。内存中仅缓存最近六首歌的分析结果。

| 上游源码 | Windows 实现和核对内容 |
| --- | --- |
| [特征提取](../MeloXDesktop/Core/Playback/AutoMix/BeatNetFeatureExtractor.swift) | [features.rs](src/beatnet/features.rs) 用 22,050 Hz 采样率、1,411 点 Hann 窗和 2,048 点 FFT 生成 136 个对数频带及正差分。同步计算能量、响度、频段比例和频谱新颖度。 |
| [BeatNetBDA](../MeloXDesktop/Resources/Models/BeatNet) | [model.rs](src/beatnet/model.rs) 直接读取原包的权重和偏置。卷积、ReLU、池化、投影、两层 150 单元 LSTM 和三分类 softmax 由 Rust 在 CPU 上执行。保留 FP16 权重，用 FP32 累加，无需额外模型下载或推理运行时。 |
| [音频分析](../MeloXDesktop/Core/Playback/AutoMix/AutoMixAudioAnalyzer.swift) | [mod.rs](src/beatnet/mod.rs) 完成自相关、快慢倍频校正、相位细化、重拍解码和置信度计算。[beatnet.js](ui/beatnet.js) 对每个 32 秒窗口重新初始化网络，按实际时长和置信度汇总，末段补零后裁掉超出曲长的帧。 |
| [切入点评分和过渡控制](../MeloXDesktop/Core/Playback/AutoMix) | [mix-plan.js](ui/mix-plan.js) 在候选拍点比较时机、乐句、能量、频谱、响度与速度。每对候选点取 17 个重叠样本。[automix.js](ui/automix.js) 对两轨分别控制淡化、保调变速和 120、1500、7000 Hz 三段均衡，按实际播放位置计算进度，过半交接。 |
| [节拍时间线](../MeloXDesktop/Core/Playback/Analysis) | 起音与模型在相邻一帧内相互确认，阈值 0.4，重拍强调阈值 0.6。最短间隔 220 毫秒，起始 55 毫秒，脉冲总长 320 毫秒。[backdrop.js](ui/backdrop.js) 按播放时钟更新径向渐变。 |
| [听歌识曲](../MeloXDesktop/Features/SongRecognition) | [recognition-worklet.js](ui/recognition-worklet.js) 以 8 kHz 单声道采集。3、6、9 秒模式每 3 秒匹配一次，识别成功后提前结束。持续识别使用最近 9 秒，按歌曲去重并保留至多 100 条结果。只有主动点击输入源并授予权限后才开始采集。音频指纹会提交给网易云，原始录音不写入本地文件。 |

## 验证与差异

- Rust 回归测试使用静音和 120 BPM 合成测试音。[独立参考脚本](tests/beatnet_reference.py) 从 ML Program 的 protobuf 定义读取真实参数，用 NumPy 计算特征与概率，生成测试向量。开发时可使用安装了 NumPy 和 protobuf 的 Python 运行 `python tests/beatnet_reference.py <coremltools-9.0-wheel路径>`。构建与运行 EXE 不需要 Python。
- WebView2 自检读取本机生成的 64 秒 WAV。检查 3,200 帧、128 个节拍和 32 个重拍，配置为 4 小节、播放至结尾时在第 56 秒开始 8 秒过渡。自检在静音输出下检查两条音轨的实际播放位置、增益、均衡、速度、暂停恢复、交接和清理。识曲工作线程使用 12 秒合成信号检验分段、滑动窗口和停止条件，不访问用户的麦克风。
- 参考脚本与 Rust 的对照不能证明与 Apple Core ML 的输出逐位一致。Windows 解码器、滤波器和调度时间也会影响声音。尚未在相同真实曲库上与 Mac 进行双机听感和数值对比，也未验证所有音频设备、共享声音和会员流。

BeatNet 模型作者为 Mojtaba Heydari。原始权重按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权，MeloX 将其转换为 Core ML。详见[上游署名](../MeloXDesktop/Resources/Models/BeatNet/BeatNet-NOTICE.md)和[随附声明](licenses/NOTICES.txt)。
