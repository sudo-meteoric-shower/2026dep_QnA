# 本地学习工作台 · expansion1

| 用途 | 启动方式 | 端口 |
| --- | --- | --- |
| 原 200 token 演示版 | [启动3.5 GPU.bat](<../version1/voice_qa_local/启动3.5 GPU.bat>) | `8001`，原入口不变 |
| 新工作台 | [启动扩展版.bat](<启动扩展版.bat>) | [8021 工作台](http://127.0.0.1:8021/voice_qa_assistant_local.html?backend=vulkan&mic=array) |

双击扩展启动器会打开独立的 Edge 窗口。手动打开请用上述 `127.0.0.1` 地址，不要改为 `localhost`，档案和模型接口只接受这个本地地址。保持 `expansion1` 与 `version1` 同级：扩展版只读复用原来存放的本地模型、教材索引和原页扫描，不复用其浏览器配置、启动端口或可写数据。两边的 Vulkan 模型分别占用显存，建议同一时间只在一边加载。旧 `expansion_ui` 不在本轮改动范围。

## 界面

采用 [DeepSeek Chat Demo](https://github.com/deepseek-ai/chat-demo) 的配色和布局参考，保留本项目的本地语音、流式问答与教材引用。左侧是对话和用户档案，中间是对话与输入，右上角「教材与模型」可展开；窄窗口可以从顶栏打开历史。上游来源见 [UI 许可说明](voice_qa_local/DEEPSEEK-UI-NOTICE.md)。未接 DeepSeek 或 Qwen 云 API。

## 用户档案与记忆

1. 左侧「本地档案」输入用户名并点「创建」，之后可按用户名切换。切换档案时会先处理待保存对话，再清空原画面的问答和临时追问主题。
2. 对话正文、回答和引用保存在本地 SQLite，打开历史可回看，刷新或重启服务后仍在。展开「记忆笔记与设置」可手动保存、修改或清空笔记。**本轮不自动从对话提取记忆，也不把长期笔记自动放进模型上下文。** 错题和任务流程尚未实现。
3. 这是可信单机使用的档案切换，不是带密码的认证。能操作这台电脑的人可以切换到其他用户名。不同档案在正常切换时不会混用数据；不要在多人互不信任的机器或网络上把它当成权限隔离服务。
4. SQLite 保存在扩展目录的 `local_data`，未提交到 Git。用户历史和笔记不随浏览器缓存清理；若清掉站点数据，自建教材的浏览器索引会丢失。旧工作区的记录不自动迁移。

## 教材

保留内置《计算机网络教程（第2版）》。在「教材与模型」里添加 PDF、DOCX 或 TXT，页面会提取正文，分块，用本机 BGE-small q8 建索引，然后选中新教材。不同用户的私有教材索引用不同的 IndexedDB 保存；同一档案切换教材时，RAG 只使用当前选中的教材。新增 PDF 的引用显示文档名和页码，内置教材保留原页翻阅和插图。无文字层的 PDF 页支持尝试 Windows 简体中文 OCR；本轮没有实测 OCR。

## 桌宠候选（只留链接）

[Ark-Pets](https://github.com/isHarryh/Ark-Pets) 有可独立运行的 Windows 桌宠，[特蕾西娅 1554](https://github.com/isHarryh/Ark-Models/tree/main/models_enemies/1554_lrtsia)、[「魔王」](https://github.com/isHarryh/Ark-Models/tree/main/models_enemies/3006_tersia)和[「演出」](https://github.com/isHarryh/Ark-Models/tree/main/models_enemies/3007_lrssia)是不同模型。引擎 GPL-3.0，角色素材版权另载于 [Ark-Models](https://github.com/isHarryh/Ark-Models/blob/main/README.md)。未下载、安装或集成任何桌宠素材。
