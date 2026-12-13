"""Preview Engine — parse uploaded files, validate, and preview data before import."""

import csv
import io
import json
import os

import frappe


def parse_google_sheet(url):
    """Parse a public Google Sheet by converting to CSV export URL."""
    import requests

    # Convert Google Sheets URL to CSV export
    # Format: https://docs.google.com/spreadsheets/d/SHEET_ID/...
    sheet_id = None
    if "/spreadsheets/d/" in url:
        parts = url.split("/spreadsheets/d/")[1].split("/")
        sheet_id = parts[0]

    if not sheet_id:
        frappe.throw("Invalid Google Sheet URL — must contain /spreadsheets/d/")

    csv_url = f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv"

    try:
        resp = requests.get(csv_url, timeout=30)
        resp.raise_for_status()
    except Exception as e:
        frappe.throw(f"Failed to load Google Sheet: {e}. Make sure the sheet is Public")

    return parse_file(file_content=resp.content, file_name=f"google_sheet_{sheet_id}.csv")


def parse_file(file_url=None, file_content=None, file_name=None):
    """Parse an uploaded Excel or CSV file and return headers + rows.

    Returns:
        {
            "headers": [col1, col2, ...],
            "rows": [[val1, val2, ...], ...],
            "total_rows": int,
            "file_name": str,
            "file_type": "xlsx" | "csv",
        }
    """
    if file_url:
        file_path = frappe.get_site_path("public" if "/public/" in file_url else "", file_url.lstrip("/"))
        if not os.path.exists(file_path):
            file_path = frappe.get_site_path(file_url.lstrip("/"))
        if not os.path.exists(file_path):
            # Try as private file
            file_doc = frappe.get_doc("File", {"file_url": file_url})
            file_path = file_doc.get_full_path()

        file_name = file_name or os.path.basename(file_path)
        with open(file_path, "rb") as f:
            file_content = f.read()

    if not file_content:
        frappe.throw("No file specified for preview")

    file_name = file_name or "unknown"
    ext = file_name.rsplit(".", 1)[-1].lower() if "." in file_name else ""

    if ext in ("xlsx", "xls"):
        return _parse_excel(file_content, file_name)
    elif ext == "csv":
        return _parse_csv(file_content, file_name)
    else:
        # Try CSV first, then Excel
        try:
            return _parse_csv(file_content, file_name)
        except Exception:
            return _parse_excel(file_content, file_name)


def _parse_excel(content, file_name):
    """Parse Excel file."""
    try:
        from openpyxl import load_workbook
    except ImportError:
        frappe.throw("openpyxl is required — pip install openpyxl")

    wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    ws = wb.active

    rows = []
    headers = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        row_vals = [_clean_cell(c) for c in row]
        if i == 0:
            headers = row_vals
        else:
            # Skip completely empty rows
            if any(v for v in row_vals):
                rows.append(row_vals)

    wb.close()

    return {
        "headers": headers,
        "rows": rows,
        "total_rows": len(rows),
        "file_name": file_name,
        "file_type": "xlsx",
    }


def _parse_csv(content, file_name):
    """Parse CSV file."""
    if isinstance(content, bytes):
        # Try UTF-8 first, then windows-1256 (common for Arabic)
        for enc in ("utf-8-sig", "utf-8", "cp1256", "latin-1"):
            try:
                text = content.decode(enc)
                break
            except (UnicodeDecodeError, ValueError):
                continue
        else:
            frappe.throw("Could not detect file encoding")
    else:
        text = content

    reader = csv.reader(io.StringIO(text))
    headers = []
    rows = []
    for i, row in enumerate(reader):
        row_vals = [c.strip() for c in row]
        if i == 0:
            headers = row_vals
        else:
            if any(v for v in row_vals):
                rows.append(row_vals)

    return {
        "headers": headers,
        "rows": rows,
        "total_rows": len(rows),
        "file_name": file_name,
        "file_type": "csv",
    }


def preview_data(file_url, limit=20, child_file_url=None):
    """Parse file (and optional child file) and return a preview (first N rows)."""
    result = parse_file(file_url=file_url)
    if child_file_url:
        from mubtkir_ai_creator.lib.remote_import.source_adapters import merge_parent_child_files
        child_result = parse_file(file_url=child_file_url)
        result = merge_parent_child_files(result, child_result)
    return {
        "headers": result["headers"],
        "main_col_count": result.get("main_col_count"),
        "rows": result["rows"][:limit],
        "total_rows": result["total_rows"],
        "file_name": result["file_name"],
        "file_type": result["file_type"],
        "preview_rows": min(limit, result["total_rows"]),
    }


def validate_data(file_url, mapping, client_site, doctype, child_file_url=None, entity_resolutions=None, default_values=None):
    """Validate mapped data against remote DocType constraints.

    Returns a list of warnings/errors per row.
    """
    from mubtkir_ai_creator.lib.remote_import.metadata import get_doctype_meta
    from mubtkir_ai_creator.lib.remote_import.source_adapters import (
        group_rows_into_documents,
        merge_parent_child_files,
    )

    # Parse file or Google Sheet
    if file_url and "docs.google.com/spreadsheets" in file_url:
        result = parse_google_sheet(file_url)
    else:
        result = parse_file(file_url=file_url)

    if child_file_url:
        child_result = parse_file(file_url=child_file_url)
        result = merge_parent_child_files(result, child_result)

    try:
        meta = get_doctype_meta(client_site, doctype)
    except Exception as e:
        if doctype == "Vouchers Entry":
            return {
                "total_rows": result["total_rows"],
                "warnings_count": 1,
                "warnings": [{"row": 0, "warnings": [
                    "تطبيق Voucher Management (DocType: Vouchers Entry) غير مثبّت على موقع العميل المستهدف"
                ]}],
            }
        raise e

    # Build field lookup
    field_lookup = {}
    for f in meta["fields"]:
        field_lookup[f["fieldname"]] = f

    if isinstance(mapping, str):
        mapping = json.loads(mapping)
    if isinstance(entity_resolutions, str) and entity_resolutions:
        entity_resolutions = json.loads(entity_resolutions)
    if isinstance(default_values, str) and default_values:
        default_values = json.loads(default_values)
    default_values = default_values or {}

    import re
    warnings = []

    # Check for required/conditional fields that are NOT mapped and have NO default value
    from mubtkir_ai_creator.lib.remote_import.mapping import _AUTO_CALCULATED_FIELDS
    mapped_targets = set(v for v in mapping.values() if v)
    for fn, fi in field_lookup.items():
        if fn in _AUTO_CALCULATED_FIELDS or fi.get("read_only"):
            continue
        is_required = fi.get("reqd")
        cond = (fi.get("mandatory_depends_on") or "").strip()
        is_conditional = False
        if cond:
            flags = re.findall(r"doc\.([a-zA-Z0-9_]+)", cond)
            is_conditional = not flags or any(fl in mapped_targets for fl in flags)
        if (is_required or is_conditional) and fn not in mapped_targets and not default_values.get(fn):
            label = fi.get("label", fn)
            kind = "Required" if is_required else "Conditionally required"
            warnings.append({"row": 0, "warnings": [f"{kind} field '{label}' is not mapped to any column in the file"]})

    for row_idx, row in enumerate(result["rows"], start=2):  # 2 = Excel row (header is 1)
        row_warnings = []
        for col_idx, header in enumerate(result["headers"]):
            target_field = mapping.get(header)
            if not target_field or col_idx >= len(row):
                continue

            value = row[col_idx]
            field_info = field_lookup.get(target_field)
            if not field_info:
                continue

            # Check required (skip if user provided a default value)
            if field_info.get("reqd") and not value and not default_values.get(target_field):
                row_warnings.append(f"Required field '{field_info.get('label', target_field)}' is empty")

            # Check data types
            if value and field_info["fieldtype"] in ("Int", "Float", "Currency", "Percent"):
                try:
                    float(str(value).replace(",", ""))
                except (ValueError, TypeError):
                    row_warnings.append(f"القيمة '{value}' ليست رقمية للحقل '{target_field}'")

        if row_warnings:
            warnings.append({"row": row_idx, "warnings": row_warnings})

    # Document-level pre-flight checks for grouped accounting DocTypes
    if doctype in ("Journal Entry", "Vouchers Entry"):
        grouped_docs = group_rows_into_documents(
            result["headers"],
            result["rows"],
            mapping,
            ignore_empty_values=True,
            remote_doctype=doctype,
            entity_resolutions=entity_resolutions,
        )
        for erow, doc_dict in grouped_docs:
            doc_warns = []
            if doctype == "Journal Entry":
                accounts = doc_dict.get("accounts") or []
                total_debit = sum(float(str(a.get("debit_in_account_currency") or 0).replace(",", "")) for a in accounts)
                total_credit = sum(float(str(a.get("credit_in_account_currency") or 0).replace(",", "")) for a in accounts)
                if abs(total_debit - total_credit) > 0.01:
                    doc_warns.append(f"القيد غير متوازن: المدين ({total_debit:.2f}) ≠ الدائن ({total_credit:.2f})")
            elif doctype == "Vouchers Entry":
                ptype = doc_dict.get("payment_type")
                if ptype and ptype not in ("Receive", "Pay", "Internal Transfer"):
                    doc_warns.append(f"نوع السند '{ptype}' غير مدعوم (المتاح: Receive, Pay, Internal Transfer)")
                if ptype in ("Receive", "Pay") and not (doc_dict.get("references") or []):
                    doc_warns.append("سند القبض/الصرف لا يحتوي على أسطر حسابات (references)")
            if doc_warns:
                warnings.append({"row": erow, "warnings": doc_warns})

    return {
        "total_rows": result["total_rows"],
        "warnings_count": len(warnings),
        "warnings": warnings[:100],  # Cap at 100
    }


def _clean_cell(value):
    """Clean a cell value for consistency."""
    if value is None:
        return ""
    if isinstance(value, (int, float)):
        # Remove .0 from integers stored as float
        if isinstance(value, float) and value == int(value):
            return str(int(value))
        return str(value)
    return str(value).strip()
