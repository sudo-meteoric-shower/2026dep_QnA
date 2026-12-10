# 本地语音问答助手 · expansion1

## 启动

双击上一级的[启动扩展版.bat](../启动扩展版.bat)。它会在独立 Edge 窗口打开 `http://127.0.0.1:8021/voice_qa_assistant_local.html?backend=vulkan&mic=array`，并只监听本机。原 200 token 演示版仍由 `../version1/voice_qa_local/启动3.5 GPU.bat` 在 8001 提供，两边不要同时加载 4B 模型。

保持 `expansion1` 与 `version1` 同级：本目录只读复用其 `models/`、`lib/transformers.min.js` 和 `book-index/`，并把模型请求映射到那里；可写数据（档案、对话、教材索引、日志）都在本目录的 `local_data`。`localhost` 不等于 `127.0.0.1`，档案和桌宠接口会拒绝前者。

## 已有功能

1. 左侧按用户名保存对话和显式记忆笔记（本机 SQLite），可回看、切换、删除；这是单机档案切换，不是密码登录。旧工作区的浏览器记录不会自动迁移。
2. 中间是对话与输入。语音录音仍为 16 kHz 单声道、20 秒上限；转写先成草稿，可改再发。流式回答、引用、原页和插图沿用原版。
3. 右上角「教材与模型」保留模型状态和教材库；自建教材按档案存在浏览器 IndexedDB，选中后只检索当前教材。无文字层的 PDF 页尝试 Windows 简体中文 OCR。
4. 特蕾西娅素材准备好后会直接显示在工作台；可在右上角改为静态或隐藏。需要 Windows 桌面小人时另行开启，默认不启动。换机先双击[准备特蕾西娅桌宠.bat](../准备特蕾西娅桌宠.bat)，详细操作见[扩展版说明](../README.md#特蕾西娅--工作台挂件)。

## 模型与索引

模型文件沿用原机布局：`../version1/reproduction_check/private/model_trials/` 下放 llama.cpp Vulkan 运行器和 Qwen3.5-4B Q4_K_M；`../version1/voice_qa_local/models/` 放 BGE、Whisper。教材索引复用 `../version1/voice_qa_local/book-index/`，页图复用其 `reproduction_check/private`。换机时按原项目说明重建索引或整体复制。

## 本机验证

- `python -B -m unittest discover -s tests -p 'test*.py' -v`：档案隔离、冲突写入、桌宠接口与进程归属。
- `node --test tests/profile-chat-storage.test.mjs`：对话保存队列不会覆盖他人记录。
- 浏览器：内置教材 1,528 块、BGE-small q8、TXT 建库、两侧档案互不串、桌宠开关与 320–1440 宽度布局均实测通过。未重测 Vulkan 问答、麦克风与 OCR。
