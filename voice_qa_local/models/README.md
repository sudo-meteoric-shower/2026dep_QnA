# 本地模型准备

Windows x64 上安装 Python 3.12 或更新版本、带 npm 的 Node.js，以及支持 Vulkan 的独立显卡驱动。双击仓库根目录的 [准备模型.bat](../../准备模型.bat)。准备完成后，双击 [启动扩展版.bat](../../启动扩展版.bat)，打开网页并点击「全部加载」。

| 用途 | 固定版本和文件来源 |
| --- | --- |
| 问答模型 | [Qwen3.5-4B 的 Unsloth Q4_K_M GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/blob/720bb031aae5488eae5d6a78768e6d826662b2ae/Qwen3.5-4B-Q4_K_M.gguf) |
| 问答运行器 | [llama.cpp b12854 的 Windows x64 Vulkan 包](https://github.com/ggml-org/llama.cpp/releases/tag/b12854) |
| 语音识别 | [Fun-ASR-Nano int8 2025-12-30](https://k2-fsa.github.io/sherpa/onnx/funasr-nano/pretrained.html)，配合 [sherpa-onnx-node 2.0.3](https://www.npmjs.com/package/sherpa-onnx-node/v/2.0.3) |
| 知识库向量 | [BGE-small-zh-v1.5 q8 ONNX](https://huggingface.co/Xenova/bge-small-zh-v1.5/tree/75c43b069aac4d136ba6bc1122f995fedcfd2781/onnx) |

[模型清单](model-assets.json)记录 URL、字节数和 SHA-256。新增文件放在本地的 local_data/model-dependencies。已有兼容文件会复用，断网后可以重新运行。首次准备需要下载约 3.6 GB，解包还需要额外磁盘空间。想只检查已有文件，可以运行 python -B voice_qa_local/prepare_models.py --check。

内置《计算机网络教程》的索引、原页和图像保存在原机器的 version1 目录。只克隆代码时可以在新工作台建立本地档案并上传自己的 PDF、DOCX 或 TXT。Whisper 回退、实验性语音唤醒和桌宠素材有各自的准备步骤。
