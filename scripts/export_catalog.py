"""Convert the catalog .xlsx into data/catalog.json for local preview and tests.

Usage:  python3 -I scripts/export_catalog.py ~/Downloads/Medicines_and_Salts.xlsx
The output folder data/ is gitignored, so the real catalog never ends up on GitHub Pages.
"""
import json
import pathlib
import sys

import openpyxl

COLUMNS = {"name": "Medicine Name", "salt": "Salt / Composition", "status": "Status"}


def main(src: str) -> None:
    ws = openpyxl.load_workbook(src, read_only=True, data_only=True).worksheets[0]
    rows = ws.iter_rows(values_only=True)
    header = [str(h or "").strip().lower() for h in next(rows)]
    idx = {k: header.index(v.lower()) if v.lower() in header else -1 for k, v in COLUMNS.items()}
    out = []
    for r in rows:
        rec = {k: ("" if i < 0 or r[i] is None else str(r[i]).strip()) for k, i in idx.items()}
        if rec["name"]:
            out.append(rec)
    dest = pathlib.Path(__file__).resolve().parent.parent / "data" / "catalog.json"
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps(out, indent=1, ensure_ascii=False))
    print(f"wrote {len(out)} rows to {dest}")


if __name__ == "__main__":
    main(sys.argv[1])
