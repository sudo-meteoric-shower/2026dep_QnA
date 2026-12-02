"""Build a local figure catalogue from the page geometry retained by Windows OCR."""
from functools import lru_cache
import io
import json
import re
import unicodedata

CAPTION = re.compile(r"^图\s*(\d{1,2})\s*[.,、·-]\s*(\d{1,3})\s*(.{2,65})$")
PROSE = re.compile(r"^(?:所示|描述了|给出了|显示了|说明了|展示了|是一个)|[。；;！？?!]")
SOURCE = re.compile(r"[a-f0-9]{64}")


@lru_cache(maxsize=2)
def catalogue(root, digest):
    if not SOURCE.fullmatch(digest):
        return []
    folder = root / f"network-{digest}"
    figures = []
    for path in sorted((folder / "pages").glob("[0-9][0-9][0-9].json")):
        page = int(path.stem)
        if not (folder / "images" / f"{page:03d}.png").is_file():
            continue
        record = json.loads(path.read_text(encoding="utf-8-sig"))
        lines = sorted(record["lines"], key=lambda line: line["y"])
        height = record["height"]
        for i, line in enumerate(lines):
            match = CAPTION.fullmatch(unicodedata.normalize("NFKC", line["text"].strip()))
            if not match or PROSE.search(match[3].strip()):
                continue
            labels = []
            for prev in reversed(lines[:i]):
                text = prev["text"].strip()
                if (line["y"] - prev["y"] > height * .48 or len(text) > 40
                        or PROSE.search(text) or re.match(r"^[图表]\s*\d", text)):
                    break
                labels.append(prev)
            if len(labels) < 3 or line["y"] - labels[-1]["y"] < height * .04:
                continue
            top = max(0, labels[-1]["y"] - round(height * .018))
            bottom = min(height, line["y"] + round(height * .03))
            figures.append(dict(number=f"{int(match[1])}.{int(match[2])}", title=match[3].strip(),
                                page=page, y=line["y"], top=top/height, bottom=bottom/height,
                                labels=" · ".join(row["text"].strip() for row in reversed(labels))))
    return figures


def cropped_png(root, digest, page, y):
    entry = next((row for row in catalogue(root, digest) if row["page"] == page and row["y"] == y), None)
    if entry is None:
        return None
    from PIL import Image
    with Image.open(root / f"network-{digest}" / "images" / f"{page:03d}.png") as image:
        top = round(entry["top"] * image.height)
        bottom = round(entry["bottom"] * image.height)
        # OCR can start at a label halfway down a plot. If the crop would cut
        # visible strokes, continue up to a clear strip of paper above them.
        ink = image.convert("L").point(lambda value: 255 if value < 160 else 0)
        rows = ink.resize((1, image.height), Image.Resampling.BOX).tobytes()
        gap = max(5, image.height // 240)
        if any(rows[max(0, top-3):top+4]):
            for y in range(top, max(gap, top-image.height//5), -1):
                if not any(rows[y-gap:y]):
                    top = y-gap
                    break
        # End in the whitespace below the caption, before the next body line.
        for y in range(entry["y"] + image.height//80, bottom-gap):
            if not any(rows[y:y+gap]):
                bottom = y+gap
                break
        region = image.crop((0, top, image.width, bottom))
        data = io.BytesIO()
        region.save(data, format="PNG")
        return data.getvalue()

def export_thumbnails(private, digest, destination):
    """Publish content-addressed previews before publishing their graph."""
    import hashlib
    from tempfile import NamedTemporaryFile
    from pathlib import Path
    from PIL import Image
    destination.mkdir(parents=True, exist_ok=True)
    rows = catalogue(private, digest)
    output = []
    for row in rows:
        encoded = cropped_png(private, digest, row["page"], row["y"])
        with Image.open(io.BytesIO(encoded)) as image:
            image.thumbnail((1050, 900), Image.Resampling.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, format="WEBP", quality=87, method=4)
        data = buffer.getvalue()
        filename = hashlib.sha256(data).hexdigest() + ".webp"
        target = destination / filename
        if not target.exists():
            with NamedTemporaryFile(dir=destination, delete=False) as f:
                f.write(data)
                temp = Path(f.name)
            try:
                temp.replace(target)
            finally:
                temp.unlink(missing_ok=True)
        output.append(dict(row, thumbnail=filename))
    return output


if __name__ == "__main__":
    import argparse
    from pathlib import Path
    cli = argparse.ArgumentParser()
    cli.add_argument("private", type=Path)
    cli.add_argument("digest")
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    print(json.dumps(export_thumbnails(args.private, args.digest, args.output)))
