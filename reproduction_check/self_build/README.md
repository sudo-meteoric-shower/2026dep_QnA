# 《计算机网络教程》预建知识库

双击 [启动本地服务.bat](../../voice_qa_local/启动本地服务.bat)，使用默认 BGE-small 快速量化档加载模型。网页会从本机加载教材索引并显示片段数，可以直接提问。上传的临时文件仍参与检索。清空知识库按钮只清空临时资料。引用显示章节、书页和 PDF 物理页。

## 重建

在仓库根目录运行。指定用户提供的《计算机网络教程》第 2 版扫描 PDF。Windows 需要简体中文 OCR 语言包，PATH 上需要 Poppler 的 pdftoppm。

```
powershell -NoProfile -ExecutionPolicy Bypass -File reproduction_check/self_build/ocr.ps1 -PdfPath "E:\桌面文件\本科\大三上\计算机网络\计算机网络教程.pdf"
python reproduction_check/self_build/prepare.py
$inputPath = 'reproduction_check/private/network-ca60b6b8e3bc15f4a2168c90842bcd120e8b84b35b7da48176ac3521b5ae6afd/chunks.json'
node reproduction_check/verify.cjs --compare=candidate --wasm-threads=4 --monitor-resources "--build-book=$inputPath" --result-tag=book-rebuild
```

录入进度、页图、OCR、含原文的索引和评测日志保存在本机 Git 忽略目录。预建文件位于 voice_qa_local/book-index，打包离线演示时一并带上。索引按来源、模型和文件哈希校验。网页显示错误时，可继续上传临时资料。

## 同题评测

在下列命令中替换四种模式和唯一标签。加入 --book-retrieve-only 并去掉 --webgpu 和 --llm-first，可以先用 BGE 单测检索。校验阶段冻结配置并把题文件换成 holdout.json。题目只以用户问题字段进入网页。

```
node reproduction_check/verify.cjs --compare=candidate --model=qwen3_17b --webgpu --monitor-resources --wasm-threads=4 --llm-first --test-book=reproduction_check/self_build/dev.json --book-mode=structured-mixed --result-tag=net-answer-structured-mixed
```

日志保存在 reproduction_check/private。score.py 生成逐题页码、预登记关键词匹配与耗时摘要。关键词用于初筛，最终判分需要逐题检查答案方向和条件。以纸书页码为可读标签，PDF 物理页为对账键。

## 扫描页校对

可以按原书校对文本，再用同一套分块和模型重建索引。校对文件留在私有目录，包含教材 SHA-256、PDF 物理页、OCR 原字串和人工核对后的字串。根对象的键为 "sourceSha" 和 "edits"。每条改动包含 "page"、"before"、"after"。原字串必须恰好匹配该页的一处 OCR 行。

    python reproduction_check/self_build/prepare.py --corrections path/to/local-corrections.json

然后按上面的命令重新构建。构建器复用文本相同的向量，并通过新清单切换到校对后的索引。原始逐页 OCR 记录可继续用于复核和复现原版。

## 优化评测

[优化回归报告](优化回归报告.md) 记录排序改动、扫描页校验、生成诊断和新题成绩。使用 optimization_holdout.json 重跑未见题。可以用 --book-ranking-ref=af30b03 加载发布版排序，用 --book-manifest 指向已保存的基线清单。基线清单引用的版本目录仍需放在本机的 book-index 下。

## 缩写和比较题

预建教材启用混合检索时，程序从 `voice_qa_local/book-query.mjs` 读取本书已核对的缩写、中文名和 PDF 物理页。页码用于核对术语来源，排序仍使用现有分块内容。定义题在检索时补入全称和定义意图。两术语比较题分别编码和检索，再合并为最多三个证据块。模型接收用户原话以及这些片段，仍按证据作答。新增缩写时请核对原书用词和物理页。该词表的设置无需重建 BGE 索引。

2026-11-30 用 [15 道定义和比较题](acronym_questions.json) 对照发布版。新版在浏览器现场生成查询向量并执行真实检索，发布版使用同样的查询向量对照。两套证据在已加载的本机 Qwen3.5 上用同样的提示回放，答案按网页清洗及必要事实判分。严格正确 **6/15 → 12/15**。原问 TCP 定义与 TCP/IP 比较均由误拒答转为正确。4 道比较题的检索平均约 46 毫秒。旧 32 题重放的前三段、顺序及得分一致。当前新题错在 UDP 和 IP 的答案遗漏主要职责，以及 RIP/OSPF 的附加说明包含错误。资料无法得知的 TCP 连接总数仍正确拒答。

## 证据覆盖与回答完整度

`structured-mixed` 下，已识别的缩写定义题同时对原问和补全称后的查询做检索，比较题先为两边各取一条直接证据。有上下文的缩写定义（例如 DNS 的 TTL）按上下文筛选。候选优先看是否解释术语的职责、类别或关键性质；必要时看同章邻段，跨一页时只接受直接解释该术语的段落。最多仍给模型三段，并保留原文和页码。规则匹配不到时沿用原检索，无需重建索引。

Qwen3.5 本地 Vulkan 的输出预算为 144 token、上下文为 2048 token。新版显示端不按英文句点去重，也不二次截断模型已经生成的答案；因生成预算结束会标明未写完。纯浏览器 WASM 的生成与显示限制沿用原有口径。

```powershell
node --test reproduction_check/self_build/book-evidence.test.mjs
node reproduction_check/verify.cjs --compare=candidate --native-gpu --monitor-resources --wasm-threads=4 --llm-first --test-book=reproduction_check/self_build/evidence_coverage_questions.json --book-mode=structured-mixed --result-tag=evidence-coverage --book-smoke
```

第二条使用无声 Edge 和本机模型，启动前需至少 8 GiB 可用内存、6 GiB 空闲显存。结果留在本机 `reproduction_check/private`，包括检索片段、原始输出、用户可见答案、首字/完整耗时、生成 token 数与结束原因。连续批次需要等系统内存回收，并保留原有资源保护。

## 学习场景

[学习场景基线](学习场景评测.md)、[学习题与必要得分点](learning_scenarios.json)、[额外六道题](study_learning_holdout.json)。新版只在本机 Vulkan 使用这些学习辅助：依题型补检直接教材原理，明显追问可借上一道独立问题识别主题，清空对话后不再带入旧主题；上一轮的生成答案不作为证据。对识别清楚且检到教材规则的 IPv4 子网、单链路时延和显式字节范围的 TCP 累计 ACK 题，本机按题给数值计算并附原理引用；含额外条件或无法核验的题由模型解释。复测使用上述浏览器评测入口替换题文件，分批执行；追问对要在同一批次按原顺序。

```powershell
node --test reproduction_check/self_build/study-answer.test.mjs reproduction_check/self_build/study-calc.test.mjs reproduction_check/self_build/book-evidence.test.mjs reproduction_check/self_build/book-relations.test.mjs
```

[关系、后续步骤与条件推导题](study_relations_scenarios.json)含截图原问及口语变式。关系题优先检索能说明两者交互的正文证据，而不是只返回两个定义。复现实测时保持题目顺序。如果本仓库的 Vulkan 页面已在 8001 打开且模型已就绪，可在原静音命令中追加 `--reuse-loaded-native`；验证器检查页面一致后只启动独立静音浏览器，不加载第二套问答模型，也不关闭现有服务。复用仍需 5 GiB 可用 RAM，并保留运行时资源保护。

### 本地预建教材图谱与答案配图

先完成整书 OCR 和结构化索引，然后在项目工作树根目录运行下面的命令。重建正文索引后再次执行。构建器使用已有 Node.js、Python 和 Pillow，无需加载问答模型。

```powershell
node reproduction_check/self_build/build-figure-graph.mjs
```

图谱和按内容哈希命名的预览图保存在本机 `voice_qa_local/book-index/<索引版本>/figure-graph/`。构建器检查正文分块指纹，先写预览，再替换图谱文件。网页校验教材和分块版本，按概念、正文中的图号引用及原页关系检索。问答时加载小型图谱并按需读取命中的图片；点击答案下方的图可打开本地教材原页。原页访问需要保留建库时的扫描目录。建库依靠教材图题与 OCR 图内标签，箭头和拓扑的含义仍须查教材说明或原图。
