# 笔记本语音问答助手 v16

## 3.5 GPU 启动

双击 `启动3.5 GPU.bat`，打开本机独立 Edge 窗口。地址为 `http://127.0.0.1:8001/voice_qa_assistant_local.html?backend=vulkan&mic=array`。点击「全部加载」，等待 Qwen3.5-4B、Fun-ASR-Nano 和 BGE 就绪再提问。网页把问题和检索结果交给本机进程，经 Vulkan 使用独立显卡生成文字。关闭本地服务时可按 Ctrl+C。原 WebGPU 和 WASM 的入口在下文。

语音识别默认使用本机 Fun-ASR-Nano int8（CPU 4 线程）。在识别下拉框仍可选择 Whisper-base。移机时安装 Node.js，在仓库的 `reproduction_check/private/listen03/` 目录安装 `sherpa-onnx-node@2.0.3`，并将本机同目录的 `sherpa-onnx-funasr-nano-int8-2025-12-30/` 权重及分词器一并复制过去。识别完成后可先修改草稿，再提交问答。

正式演示使用手动录音。点击麦克风开始，再点一次结束，核对草稿后发送。默认页面隐藏唤醒入口。仅复测唤醒实验时，在上述网址末尾加 `&wake=1`，加载模型后点「开启语音唤醒」。说“小爱同学”，看到“已唤醒，请说问题”后再说题目，停顿约一秒会转写并自动发送。最近一条自动发送的语音问题答完后可点「修改并重问」，改好按回车替换这一轮；点「取消修改」保留原问题。手动点击麦克风仍先出草稿。点「关闭语音唤醒」可释放监听麦克风。播报优先使用浏览器可用的本地中文语音。浏览器没有可用语音时，通过问答服务调用 Windows 中文语音生成音频，由浏览器播放。请在 Windows 的「时间和语言 → 语音」安装简体中文语音。播报沿用浏览器的系统音量和输出设备。

迁移唤醒功能时，从本机项目复制 `reproduction_check/private/listen03/kws/` 中的 `tokens.txt` 及 encoder、decoder、joiner 三个 epoch-12 int8 ONNX 文件。该目录与语音识别器共用已安装的 sherpa-onnx-node。

换电脑时先准备本地 BGE、Whisper 和教材索引，再准备以下文件。Vulkan 运行器只需解压，GPU 驱动需要能识别独显。

| 文件 | 放置位置（仓库根目录下） | 发布地址 |
| --- | --- | --- |
| llama.cpp b12854 Windows Vulkan x64 ZIP 的解压文件 | `reproduction_check/private/model_trials/llama-b12854-vulkan/`，目录内应有 `llama-server.exe` 和随包 DLL | [官方发布](https://github.com/ggml-org/llama.cpp/releases/expanded_assets/b12854) |
| Qwen3.5-4B-Q4_K_M.gguf | `reproduction_check/private/model_trials/models/` | [Unsloth 量化权重](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/blob/main/Qwen3.5-4B-Q4_K_M.gguf) |

GGUF 的 SHA-256 为 `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4`。对应运行器 ZIP 的 SHA-256 为 `64866c1c6d56d4ac9a9522061e6a0cc56b35bb7720649926f58b2afdb2571c94`。也可以设置 `VOICE_QA_LLAMA_SERVER` 和 `VOICE_QA_QWEN35_MODEL` 为文件的绝对路径。切换电脑时，教材索引请按[教材建库说明](../reproduction_check/self_build/README.md)重建或从原机复制。运行器、索引、权重和原始记录均由使用者存放在本机。

本分支是本机 GPU 性能实验。老师原提示指定纯浏览器 WASM，相关交付取舍参见[模型试跑报告](../reproduction_check/self_build/模型试跑报告.md)。

## 浏览器内推理

双击 `启动本地服务.bat` 即可在 GPU 专用 Edge 窗口打开问答页。启动器会复用已经运行的项目服务；新启动服务时请保留命令窗口。专用窗口和日常使用的 Edge 可以同时打开。也可在本目录运行 `python serve.py --open-gpu --prefer-mic-array`。服务仅监听本机，提供 JavaScript 和 WASM 的 MIME 类型及浏览器多线程所需的响应头。本机普通 `python -m http.server 8000` 会把 .mjs 标成 text/plain，浏览器无法加载该模块。演示使用上述启动器。

1. 本分支页面自动选中 Whisper-base、Qwen3-1.7B 和 bge-small-zh-v1.5。点击「全部加载」或各卡片的「加载」。顶部自检检查当前配置的本地文件，卡片「已就绪」表示推理管线已加载。
2. 上传有可提取正文的 PDF、Word（DOCX）、Excel（XLSX/XLS）或 TXT，可多选。BGE 将 360 字符、重叠 60 字符的原文窗口编码为单位向量。改变向量模型或精度后请重新上传资料建索引。
3. BAT 打开的页面会在点击录音时优先选择麦克风阵列，阵列不可用时使用系统默认输入。直接访问普通网址会优先请求系统默认输入。录音按钮旁显示实际设备名。输入问题，或点击麦克风开始录音，再次点击停止。录音使用 16 kHz 单声道 PCM，裁剪静音后做音量归一化，最长 20 秒。点击红色停止按钮后会立即关闭麦克风，再进入「语音识别中…」；此时不再录音。Whisper 的转写先经 [OpenCC-JS](vendor/opencc-js/NOTICE.md) 本地转成简体，显示为可编辑草稿；已有输入不会被覆盖。候选术语需主动点击才替换，回车或点击发送才提交给检索。打字输入不经过语音清洗。纯浏览器入口默认使用 Whisper-base；[同音频模型对照](../reproduction_check/self_build/专业术语语音识别对照.md)记录了 small 的收益和耗时。
4. 启用知识库时，取相似度最高的三个片段作为依据。Qwen 使用自身分词器和对话模板，逐段显示简体中文回答；最终清理重复、思考标记和套话，展示引用。语音按钮调用浏览器本地中文语音。清空对话保留本次建好的索引，关闭页面会释放索引。
5. 语音识别可选 Whisper tiny/base/small，问答可选 Qwen3-0.6B、Qwen2.5-1.5B、Qwen3-1.7B，向量可选 BGE small/base。两个 Qwen3 在 WebGPU 上均使用 q4f16。Qwen2.5 使用 CPU WASM q8。快速档的 Whisper 和 BGE 均用 q8，高精度档的 Whisper 使用 fp32 编码器及 q8 解码器，BGE 使用 q4。档位名称沿用课堂提示词，实际答案质量须用题目验证。

浏览器只从 `models/`、`lib/` 和 `ort/` 加载。仅当准备离线模型时运行 `python download_models.py`，脚本从 ModelScope 下载并核对文件大小和 SHA-256。老师提示词列出的 1.5B 模型在纯 WASM 下完整生成约 77 秒属于参考值。看到首字和整段回答完成是两个不同的时间点，本机逐题结果见项目测试目录。

静音复核可在上一层目录执行 `node reproduction_check/verify.cjs --audit`。测试使用虚拟麦克风和合成输入，拦截系统播放，保留浏览器原始回答、引用、耗时和错误记录。若本机 Vulkan 页面已启动并加载模型，可用 `node reproduction_check/verify.cjs --compare=candidate --native-gpu --reuse-loaded-native --monitor-resources --wasm-threads=4 --classroom-voice --asr-input-only --result-tag=listen-asr` 单独验证第二次点击是否关闭录音及实际简体转写。

本分支的 GPU 问答会检查硬件适配器与 shader-f16。选用 Qwen3-1.7B 时，检索后的提示要求首句直接回答并保留数值和条件；0.6B 使用原指令。在地址末尾添加 `?backend=wasm` 可使用 CPU 对照，此时快速档的问答权重为 q8。运行性能比较时使用 [WebGPU 复测步骤](../reproduction_check/静音评测/WebGPU同题对照.md)。

整书预建知识库见 [教材建库说明](../reproduction_check/self_build/README.md)。
