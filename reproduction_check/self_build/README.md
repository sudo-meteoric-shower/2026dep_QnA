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
