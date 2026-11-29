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
