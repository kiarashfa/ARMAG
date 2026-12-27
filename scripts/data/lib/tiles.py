"""Tile pictures into one sheet, whole and uncropped, each with its label.

Reads a JSON job on stdin:

    {"out": "sheet.jpg", "edge": 620, "columns": 2, "corner": "random",
     "tiles": [{"label": "01", "path": "a.webp"}, {"label": "K7Q2", "bytes_b64": "..."}]}

`corner: random` puts each label in a different corner, so a label can only be
read by looking at the sheet. Prints {"drawn": n, "skipped": [...]}.
"""

import base64
import io
import json
import random
import sys

from PIL import Image, ImageDraw, ImageFont, ImageOps

GAP = 8
BACKGROUND = (28, 28, 26)


def main():
    job = json.load(sys.stdin)
    edge, columns = job["edge"], job["columns"]
    height = round(edge * 0.72)
    font = ImageFont.load_default(size=max(14, edge // 20))
    tiles, skipped = [], []
    for tile in job["tiles"]:
        try:
            source = tile.get("path") or io.BytesIO(base64.b64decode(tile["bytes_b64"]))
            image = ImageOps.exif_transpose(Image.open(source)).convert("RGB")
        except Exception as error:  # an unreadable file must not cost the sheet
            skipped.append(f"{tile['label']}: {error}")
            continue
        image.thumbnail((edge, height))
        cell = Image.new("RGB", (edge, height), BACKGROUND)
        cell.paste(image, ((edge - image.width) // 2, (height - image.height) // 2))
        draw = ImageDraw.Draw(cell)
        left, top, right, bottom = draw.textbbox((0, 0), tile["label"], font=font)
        w, h = right - left + 14, bottom - top + 12
        x, y = 0, 0
        if job.get("corner") == "random":
            x, y = random.choice([0, edge - w]), random.choice([0, height - h])
        draw.rectangle((x, y, x + w, y + h), fill=(0, 0, 0))
        draw.text((x + 7 - left, y + 6 - top), tile["label"], fill=(255, 255, 255), font=font)
        tiles.append(cell)
    if tiles:
        columns = min(columns, len(tiles))
        rows = -(-len(tiles) // columns)
        sheet = Image.new(
            "RGB", (columns * (edge + GAP) + GAP, rows * (height + GAP) + GAP), BACKGROUND
        )
        for i, cell in enumerate(tiles):
            sheet.paste(cell, (GAP + i % columns * (edge + GAP), GAP + i // columns * (height + GAP)))
        sheet.save(job["out"], quality=84)
    print(json.dumps({"drawn": len(tiles), "skipped": skipped}))


main()
