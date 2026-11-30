"""Prepare both chunk layouts from the same local OCR records."""
import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path

BOOK = "计算机网络教程（第2版）"
PAGE_COUNT = 440
SOURCE_SHA = "ca60b6b8e3bc15f4a2168c90842bcd120e8b84b35b7da48176ac3521b5ae6afd"
PRIVATE = Path(__file__).resolve().parents[1] / "private" / f"network-{SOURCE_SHA}"
# The text is bound to physical PDF pages. Printed folios are checked via footer OCR.
CHAPTER = re.compile(r"第\s*([1-9])\s*章")
SECTION = re.compile(r"^\s*([1-9])\s*[.．、]\s*(\d{1,2})(?:\s*[.．]\s*\d{1,2})?\s+\D")
FOLIO = re.compile(r"^\s*[·•.．]?\s*((?:[0-9]\s*){1,3})[·•.．]?\s*$")
END = re.compile(r"(?<=[。！？；])")


def normalize(text):
    text = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff，。！？：；、）])", "", text)
    text = re.sub(r"(?<=[（，。！？：；、])\s+(?=[\u3400-\u9fff])", "", text)
    return re.sub(r"\s+", " ", text).strip()


def apply_corrections(pages, path):
    corrections = json.loads(path.read_text(encoding="utf-8-sig"))
    if corrections["sourceSha"] != SOURCE_SHA:
        raise ValueError("校对文件不对应本版教材")
    by_page = {page["pdfPage"]: page for page in pages}
    for edit in corrections["edits"]:
        page = by_page.get(edit["page"])
        if page is None:
            continue
        before, after = edit["before"], edit["after"]
        if not before or not after or sum(line["text"].count(before) for line in page["lines"]) != 1:
            raise ValueError(f"OCR 校对原文没有唯一匹配，PDF 第 {edit['page']} 页")
        for line in page["lines"]:
            if before in line["text"]:
                line["text"] = line["text"].replace(before, after, 1)
                break


def read_pages(first, last, corrections=None):
    raw = [json.loads((PRIVATE / "pages" / f"{n:03}.json").read_text(encoding="utf-8"))
           for n in range(first, last + 1)]
    errors = [p["pdfPage"] for p in raw if p["status"] == "error"]
    if errors:
        raise ValueError(f"OCR 失败页 {errors}")
    if corrections is not None:
        apply_corrections(raw, corrections)
    chapter = None
    for p in raw:
        n = p["pdfPage"]
        p["lines"] = sorted(p.get("lines", []), key=lambda l: l["y"])
        # Contents p. 7 and page images at chapter boundaries corroborate this offset.
        p["printed"] = n - 9 if 10 <= n <= 439 else None
        headings = [CHAPTER.search(unicodedata.normalize("NFKC", line["text"])) for line in p["lines"]
                    if 10 <= n and line["y"] < p["height"] * .22 and len(line["text"]) < 35]
        for heading in filter(None, headings):
            new_chapter = int(heading[1])
            if chapter is None or new_chapter == chapter + 1:
                chapter = new_chapter
        p["chapter"] = chapter
        p["body"] = []
        for line in p["lines"]:
            if line["y"] >= p["height"] * .90 and FOLIO.fullmatch(normalize(line["text"])):
                continue
            text = normalize(line["text"])
            if text:
                p["body"].append((line["y"], text))
        if n == 440:
            p["body"] = []
            p["status"] = "distribution-metadata"
            continue
        p["status"] = "text" if any(re.search(r"[\u3400-\u9fff]", s) for _, s in p["body"]) else "review"
    return raw


def fixed(pages):
    for p in pages:
        text = "\n".join(s for _, s in p["body"])
        for start in range(0, len(text), 300):
            yield text[start:start + 360], p, p
            if start + 360 >= len(text):
                break


def structured(pages):
    block = ""
    start = previous = None
    for p in pages:
        lines = p["body"]
        for index, (y, line) in enumerate(lines):
            heading = SECTION.match(line) or CHAPTER.match(line)
            if block and (heading or previous["chapter"] != p["chapter"]
                          or p["pdfPage"] - previous["pdfPage"] > 1
                          or (index and y - lines[index - 1][0] > 81 and len(block) >= 160)):
                yield block, start, previous
                block, start = "", None
            for sentence in END.split(line):
                if block and len(block) + len(sentence) > 450:
                    yield block, start, previous
                    block, start = "", None
                if not block:
                    start = p
                block += sentence
                previous = p
    if block:
        yield block, start, previous


def rows_for(chunks):
    rows = []
    for text, first, last in chunks:
        if not text.strip():
            continue
        pdf = [first["pdfPage"], last["pdfPage"]]
        printed = [first["printed"], last["printed"]]
        label = str(pdf[0]) if pdf[0] == pdf[1] else f"{pdf[0]}–{pdf[1]}"
        location = f"PDF 第 {label} 页"
        if all(printed):
            folio = str(printed[0]) if printed[0] == printed[1] else f"{printed[0]}–{printed[1]}"
            location = f"书页 {folio} · {location}"
        chapter = f"第 {first['chapter']} 章 · " if first['chapter'] else ""
        rows.append(dict(id=len(rows), text=text, pdf=pdf, printed=printed,
                         source=f"{BOOK} · {chapter}{location}", chapter=first["chapter"]))
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--first", type=int, default=1)
    parser.add_argument("--last", type=int, default=PAGE_COUNT)
    parser.add_argument("--corrections", type=Path, help="基于原扫描页校对的本地修订文件")
    args = parser.parse_args()
    if not 1 <= args.first <= args.last <= PAGE_COUNT:
        parser.error("PDF 页段无效")
    pages = read_pages(args.first, args.last, args.corrections)
    output = dict(book=BOOK, sourceSha=SOURCE_SHA, first=args.first, last=args.last,
                  pages=[{k:p[k] for k in ("pdfPage", "printed", "chapter", "status")} for p in pages],
                  layouts=dict(fixed=rows_for(fixed(pages)), structured=rows_for(structured(pages))))
    filename = PRIVATE / ("chunks.json" if args.first == 1 and args.last == PAGE_COUNT else "sample.json")
    temp = filename.with_suffix(".tmp")
    temp.write_text(json.dumps(output, ensure_ascii=False), encoding="utf-8")
    temp.replace(filename)
    print(json.dumps(dict(pages=len(pages), review=[p["pdfPage"] for p in pages if p["status"]=="review"],
                          layouts={k:len(v) for k,v in output["layouts"].items()})))


if __name__ == "__main__":
    main()
