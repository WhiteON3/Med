from __future__ import annotations

import json
import sys
from pathlib import Path

from docx import Document
from openpyxl import load_workbook


def cell_value(value):
    if value is None:
        return ""
    return value


def inspect_docx(path: Path) -> dict:
    doc = Document(path)
    paragraphs = []
    for i, paragraph in enumerate(doc.paragraphs):
        text = paragraph.text.strip()
        if text:
            paragraphs.append(
                {
                    "index": i,
                    "style": paragraph.style.name if paragraph.style else "",
                    "text": text,
                }
            )

    tables = []
    for ti, table in enumerate(doc.tables):
        rows = []
        for row in table.rows:
            rows.append([cell.text.strip() for cell in row.cells])
        tables.append({"index": ti, "rows": rows})

    return {
        "paragraph_count": len(doc.paragraphs),
        "paragraphs": paragraphs,
        "table_count": len(doc.tables),
        "tables": tables,
        "sections": len(doc.sections),
    }


def inspect_xlsx(path: Path) -> dict:
    wb_values = load_workbook(path, data_only=True)
    wb_formulas = load_workbook(path, data_only=False)
    sheets = []
    for sheet_name in wb_values.sheetnames:
        ws_values = wb_values[sheet_name]
        ws_formulas = wb_formulas[sheet_name]
        rows = []
        for row in ws_values.iter_rows():
            values = [cell_value(cell.value) for cell in row]
            formulas = [cell_value(ws_formulas[cell.coordinate].value) for cell in row]
            if any(v != "" for v in values) or any(f != "" for f in formulas):
                rows.append({"row": row[0].row, "values": values, "formulas": formulas})
        sheets.append(
            {
                "title": sheet_name,
                "max_row": ws_values.max_row,
                "max_col": ws_values.max_column,
                "rows": rows,
            }
        )
    return {"sheets": sheets}


def main() -> None:
    contract, kp, spec = map(Path, sys.argv[1:4])
    result = {
        "contract": inspect_docx(contract),
        "kp": inspect_xlsx(kp),
        "spec": inspect_xlsx(spec),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2, default=str))


if __name__ == "__main__":
    main()
