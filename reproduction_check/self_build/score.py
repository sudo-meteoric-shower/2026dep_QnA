"""Summarize the private browser traces without publishing OCR excerpts."""
import argparse
import json
import re
from pathlib import Path
from statistics import mean

HERE = Path(__file__).resolve().parent
PRIVATE = HERE.parent / "private"
MODES = ("fixed-dense", "fixed-mixed", "structured-dense", "structured-mixed")

def matches(patterns, text):
    return all(re.search(p, text, re.I | re.S) for p in patterns)

def pages(sources):
    numbers = set()
    for source in sources:
        m = re.search(r"PDF 第 (\d+)(?:–(\d+))? 页", source["source"])
        if m:
            numbers.update(range(int(m[1]), int(m[2] or m[1]) + 1))
    return sorted(numbers)

def run(label, questions, answers):
    source = PRIVATE / f"book-net-{label}.json"
    log = json.loads(source.read_text(encoding="utf-8"))
    if log.get("failure") or log["remoteRequests"] or log["failedRequests"]:
        raise ValueError(f"浏览器验证失败 {source.name}")
    rows = []
    for q in questions:
        recorded = log["checks"][q["id"]]
        found = pages(recorded["sources"])
        cited = q["page"] in found if q["page"] else None
        evidence = " ".join(s["text"] for s in recorded["sources"])
        complete = cited and matches(q["evidence"], evidence) if q["page"] else None
        row = dict(id=q["id"], page=q["page"], found=found, cited=cited, complete=complete,
                   retrieveMs=round(recorded["retrievalMs"], 2))
        if answers:
            row.update(passMatch=matches(q["matches"], recorded["text"]),
                       rawMatch=matches(q["matches"], recorded["raw"]),
                       firstMs=recorded["firstMs"], totalMs=recorded["totalMs"],
                       gpu=recorded["gpuSubmissions"])
        rows.append(row)
    present = [r for r in rows if r["page"]]
    result = dict(n=len(rows), supported=len(present), cite=sum(r["cited"] for r in present),
                  complete=sum(r["complete"] for r in present),
                  meanRetrievalMs=round(mean(r["retrieveMs"] for r in rows), 2))
    if answers:
        first = [r["firstMs"] for r in rows if r["firstMs"] is not None]
        result.update(answerMatches=sum(r["passMatch"] for r in rows),
                      refused=sum(r["passMatch"] for r in rows if not r["page"]),
                      meanFirstMs=round(mean(first), 2) if first else None,
                      meanTotalMs=round(mean(r["totalMs"] for r in rows), 2))
    return dict(result=result, rows=rows)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--holdout", metavar="MODE")
    parser.add_argument("--phase", choices=["retrieval","answer","both"], default="both")
    args = parser.parse_args()
    if args.holdout:
        questions=json.loads((HERE/"holdout.json").read_text(encoding="utf-8"))
        print(json.dumps(run("holdout-"+args.holdout,questions,True),ensure_ascii=False))
        return
    questions=json.loads((HERE/"dev.json").read_text(encoding="utf-8"))
    phases = ("retrieval","answer") if args.phase=="both" else (args.phase,)
    for phase in phases:
        result = {m:run(phase+"-"+m,questions,phase=="answer") for m in MODES}
        print(json.dumps({phase:result},ensure_ascii=False))

if __name__ == "__main__":
    main()
