# 本地学习工作台 · expansion1

| 用途 | 启动方式 | 端口 |
| --- | --- | --- |
| 原 200 token 演示版 | [启动3.5 GPU.bat](<../version1/voice_qa_local/启动3.5 GPU.bat>) | `8001`，原入口不变 |
| 新工作台 `expansion1` | 本目录的 [启动扩展版.bat](<启动扩展版.bat>) | [8021 工作台](http://127.0.0.1:8021/voice_qa_assistant_local.html?backend=vulkan&mic=array) |
| 早期界面原型 `expansion_ui` | 有[同名启动脚本](<../expansion_ui/启动扩展版.bat>)，只保留参考 | `8011`，不是新版 |

双击本目录的扩展启动器会打开独立 Edge 窗口，标题和左栏版本标记可核对 `expansion1`。请保留启动的控制台；关闭后，旧标签页不会自动恢复服务。手动打开请用上述 `127.0.0.1` 地址，不要改成 `localhost`。保持 `expansion1` 与 `version1` 同级：扩展版只读复用原模型、教材索引和扫描页，不共享端口、浏览器配置或可写数据。`expansion_ui` 有早期三栏历史和教材库，不含新版账号和 SQLite 记忆；它的数据不会自动迁到 `expansion1`。旧原型不必启动，也没有被覆盖。两边不要同时加载 Vulkan 4B 模型。

## 界面

采用 [DeepSeek Chat Demo](https://github.com/deepseek-ai/chat-demo) 的配色和布局参考，保留本项目的本地语音、流式问答与教材引用。左侧是对话和用户档案，中间是对话与输入，右上角「教材与模型」可展开；窄窗口可以从顶栏打开历史。上游来源见 [UI 许可说明](voice_qa_local/DEEPSEEK-UI-NOTICE.md)。未接 DeepSeek 或 Qwen 云 API。

## 用户档案与记忆

1. 左侧「本地档案」输入用户名并点「创建」，之后可按用户名切换。切换档案时会先处理待保存对话，再清空原画面的问答和临时追问主题。
2. 对话正文、回答和引用保存在本地 SQLite，打开历史可回看，刷新或重启服务后仍在。展开「记忆笔记与设置」可手动保存、修改或清空笔记。**本轮不自动从对话提取记忆，也不把长期笔记自动放进模型上下文。** 错题和任务流程尚未实现。
3. 这是可信单机使用的档案切换，不是带密码的认证。能操作这台电脑的人可以切换到其他用户名。不同档案在正常切换时不会混用数据；不要在多人互不信任的机器或网络上把它当成权限隔离服务。
4. SQLite 保存在扩展目录的 `local_data`，未提交到 Git。用户历史和笔记不随浏览器缓存清理；若清掉站点数据，自建教材的浏览器索引会丢失。旧工作区的记录不自动迁移。

## 教材

保留内置《计算机网络教程（第2版）》。在「教材与模型」里添加 PDF、DOCX 或 TXT，页面会提取正文，分块，用本机 BGE-small q8 建索引，然后选中新教材。不同用户的私有教材索引用不同的 IndexedDB 保存；同一档案切换教材时，RAG 只使用当前选中的教材。新增 PDF 的引用显示文档名和页码，内置教材保留原页翻阅和插图。无文字层的 PDF 页支持尝试 Windows 简体中文 OCR；本轮没有实测 OCR。

## 特蕾西娅 · 可选工作台挂件

本机已关闭工作台挂件和 Windows 桌宠。`local_data/ark-pets/disabled.flag` 存在时，工作台不显示挂件或设置入口，服务也拒绝启动桌面小窗。素材保留；下述操作只适用于启用该功能的环境。

- [启动扩展版](<启动扩展版.bat>) 后，[特蕾西娅 1554](https://github.com/isHarryh/Ark-Models/tree/40f15061a722e2d7afbc743c75d991b4db3c0203/models_enemies/1554_lrtsia)直接显示在 `8021` 工作台。宽屏空对话显示完整角色；有消息或窗口较窄时，收进顶栏，不挡对话和输入区。可在顶栏的特蕾西娅面板选动态、静态或隐藏；设置保存在当前浏览器。系统开启「减少动态效果」时只显示静态图。
- 挂件播放的是从原始角色模型离线导出的 `C1_Idle` 完整待机片段。打开网页不会启动桌面程序，也不需要向量模型或问答模型就绪。若确实想放到 Windows 桌面，在同一面板展开「Windows 桌宠」后手动开启；它默认关闭、不置顶、不走动。需要鼠标穿透时用 Ark-Pets 托盘中的「透明模式」。
- 换机若提示素材未准备，双击 [准备特蕾西娅桌宠.bat](<准备特蕾西娅桌宠.bat>)，然后刷新页面。首次准备需要 Windows 和 Python Pillow（缺少时可用 `python -m pip install Pillow` 安装），会校验并复用已下载的 [Ark-Pets v3.14.0 Windows 便携包](https://github.com/isHarryh/Ark-Pets/releases/tag/v3.14.0)、单一角色文件和 [Rhino 渲染辅助组件](https://github.com/mozilla/rhino/tree/Rhino1_7_15_Release)。准备后挂件完全离线。没有要运行的安装程序；只想准备 Windows 桌宠可运行 `python -m voice_qa_local.ark_pet_setup --native-only`。
- 便携程序、角色文件、导出的 PNG/APNG 和日志均只留在扩展目录的 `local_data/ark-pets`，不进入 Git 或课程提交包。[Ark-Pets](https://github.com/isHarryh/Ark-Pets) 引擎为 GPL-3.0；游戏素材属鹰角网络，按 [Ark-Models 的版权声明](https://github.com/isHarryh/Ark-Models/blob/main/README.md#版权声明)仅在本机非商业演示。
