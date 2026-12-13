"""Source System Adapters — normalize exports from Daftra, Qoyod, Odoo, and General/ERPNext."""

from datetime import date, datetime
from decimal import Decimal
import re

SOURCE_SYSTEMS = ("General / ERPNext", "Daftra", "Qoyod", "Odoo")

# Default column-header → ERPNext/Vouchers Entry fieldname hints per source system and DocType.
# Keys are matched case-insensitively after stripping whitespace/BOM.
SOURCE_PRESETS = {
    "Daftra": {
        "Item": {
            "product_code": "item_code",
            "productcode": "item_code",
            "code": "item_code",
            "sku": "item_code",
            "رقم الصنف": "item_code",
            "كود المنتج": "item_code",
            "name": "item_name",
            "product_name": "item_name",
            "productname": "item_name",
            "اسم المنتج": "item_name",
            "اسم الصنف": "item_name",
            "description": "description",
            "الوصف": "description",
            "unit_price": "standard_rate",
            "unitprice": "standard_rate",
            "selling_price": "standard_rate",
            "سعر البيع": "standard_rate",
            "buy_price": "valuation_rate",
            "buyprice": "valuation_rate",
            "purchase_price": "valuation_rate",
            "سعر الشراء": "valuation_rate",
            "trackstock": "is_stock_item",
            "track_stock": "is_stock_item",
            "barcode": "barcodes.barcode",
            "الباركود": "barcodes.barcode",
            "category": "item_group",
            "التصنيف": "item_group",
            "unit": "stock_uom",
            "الوحدة": "stock_uom",
        },
        "Customer": {
            "business_name": "customer_name",
            "client_name": "customer_name",
            "name": "customer_name",
            "اسم العميل": "customer_name",
            "الاسم التجاري": "customer_name",
            "tax_number": "tax_id",
            "vat_number": "tax_id",
            "الرقم الضريبي": "tax_id",
            "email": "email_id",
            "البريد الإلكتروني": "email_id",
            "phone": "mobile_no",
            "mobile": "mobile_no",
            "الجوال": "mobile_no",
            "الهاتف": "mobile_no",
            "country_code": "territory",
            "city": "customer_primary_address",
        },
        "Supplier": {
            "business_name": "supplier_name",
            "supplier_name": "supplier_name",
            "name": "supplier_name",
            "اسم المورد": "supplier_name",
            "tax_number": "tax_id",
            "vat_number": "tax_id",
            "الرقم الضريبي": "tax_id",
            "email": "email_id",
            "phone": "mobile_no",
            "mobile": "mobile_no",
            "الجوال": "mobile_no",
        },
        "Sales Invoice": {
            "no": "naming_series",
            "invoice_no": "po_no",
            "invoiceno": "po_no",
            "رقم الفاتورة": "po_no",
            "date": "posting_date",
            "invoice_date": "posting_date",
            "issuedate": "posting_date",
            "تاريخ الفاتورة": "posting_date",
            "dueafter": "due_date",
            "due_date": "due_date",
            "client_name": "customer",
            "clientbusinessname": "customer",
            "customer_name": "customer",
            "العميل": "customer",
            "اسم العميل": "customer",
            "currency_code": "currency",
            "currencycode": "currency",
            "العملة": "currency",
            "notes": "remarks",
            "ملاحظات": "remarks",
            "item": "items.item_name",
            "item_code": "items.item_code",
            "product_code": "items.item_code",
            "productcode": "items.item_code",
            "itemcode": "items.item_code",
            "كود الصنف": "items.item_code",
            "item_name": "items.item_name",
            "product_name": "items.item_name",
            "productname": "items.item_name",
            "اسم الصنف": "items.item_name",
            "description": "items.description",
            "quantity": "items.qty",
            "qty": "items.qty",
            "الكمية": "items.qty",
            "unit_price": "items.rate",
            "unitprice": "items.rate",
            "price": "items.rate",
            "السعر": "items.rate",
            "discount": "items.discount_amount",
            "discountpercent": "items.discount_percentage",
            "الخصم": "items.discount_amount",
        },
        "Purchase Invoice": {
            "no": "bill_no",
            "invoice_no": "bill_no",
            "رقم الفاتورة": "bill_no",
            "date": "posting_date",
            "تاريخ الفاتورة": "posting_date",
            "supplier_name": "supplier",
            "business_name": "supplier",
            "المورد": "supplier",
            "اسم المورد": "supplier",
            "currency_code": "currency",
            "item": "items.item_name",
            "item_code": "items.item_code",
            "product_code": "items.item_code",
            "item_name": "items.item_name",
            "product_name": "items.item_name",
            "description": "items.description",
            "quantity": "items.qty",
            "qty": "items.qty",
            "unit_price": "items.rate",
            "price": "items.rate",
        },
        "Journal Entry": {
            "entry_no": "cheque_no",
            "reference": "cheque_no",
            "رقم القيد": "cheque_no",
            "date": "posting_date",
            "التاريخ": "posting_date",
            "notes": "user_remark",
            "description": "user_remark",
            "البيان": "user_remark",
            "account": "accounts.account",
            "الحساب": "accounts.account",
            "debit": "accounts.debit_in_account_currency",
            "مدين": "accounts.debit_in_account_currency",
            "credit": "accounts.credit_in_account_currency",
            "دائن": "accounts.credit_in_account_currency",
            "party_type": "accounts.party_type",
            "party": "accounts.party",
            "cost_center": "accounts.cost_center",
            "مركز التكلفة": "accounts.cost_center",
        },
        "Vouchers Entry": {
            "voucher_no": "reference_no",
            "reference_no": "reference_no",
            "رقم السند": "reference_no",
            "date": "posting_date",
            "التاريخ": "posting_date",
            "type": "payment_type",
            "payment_type": "payment_type",
            "نوع السند": "payment_type",
            "mode_of_payment": "mode_of_payment",
            "طريقة الدفع": "mode_of_payment",
            "notes": "remarks",
            "remarks": "remarks",
            "البيان": "remarks",
            "account": "references.account",
            "الحساب": "references.account",
            "amount": "references.amount",
            "المبلغ": "references.amount",
            "party_type": "references.party_type",
            "party": "references.party",
            "cost_center": "references.cost_center",
            "مركز التكلفة": "references.cost_center",
            "project": "references.project",
            "المشروع": "references.project",
            "line_remark": "references.user_remark",
        },
    },
    "Qoyod": {
        "Item": {
            "sku": "item_code",
            "رمز المنتج": "item_code",
            "name_ar": "item_name",
            "name_en": "item_name",
            "اسم المنتج": "item_name",
            "selling_price": "standard_rate",
            "سعر البيع": "standard_rate",
            "buying_price": "valuation_rate",
            "سعر التكلفة": "valuation_rate",
            "barcode": "barcodes.barcode",
            "الباركود": "barcodes.barcode",
            "unit": "stock_uom",
            "category": "item_group",
        },
        "Customer": {
            "name": "customer_name",
            "الاسم": "customer_name",
            "organization": "customer_name",
            "tax_number": "tax_id",
            "الرقم الضريبي": "tax_id",
            "email": "email_id",
            "phone": "mobile_no",
        },
        "Supplier": {
            "name": "supplier_name",
            "الاسم": "supplier_name",
            "tax_number": "tax_id",
            "الرقم الضريبي": "tax_id",
            "email": "email_id",
            "phone": "mobile_no",
        },
        "Sales Invoice": {
            "reference": "po_no",
            "رقم المرجع": "po_no",
            "issue_date": "posting_date",
            "تاريخ الإصدار": "posting_date",
            "contact_name": "customer",
            "اسم العميل": "customer",
            "product_sku": "items.item_code",
            "رمز المنتج": "items.item_code",
            "product_name": "items.item_name",
            "اسم المنتج": "items.item_name",
            "quantity": "items.qty",
            "الكمية": "items.qty",
            "unit_price": "items.rate",
            "سعر الوحدة": "items.rate",
        },
        "Journal Entry": {
            "reference": "cheque_no",
            "رقم القيد": "cheque_no",
            "date": "posting_date",
            "التاريخ": "posting_date",
            "description": "user_remark",
            "الوصف": "user_remark",
            "account_name": "accounts.account",
            "الحساب": "accounts.account",
            "debit": "accounts.debit_in_account_currency",
            "مدين": "accounts.debit_in_account_currency",
            "credit": "accounts.credit_in_account_currency",
            "دائن": "accounts.credit_in_account_currency",
        },
        "Vouchers Entry": {
            "reference": "reference_no",
            "رقم السند": "reference_no",
            "date": "posting_date",
            "التاريخ": "posting_date",
            "kind": "payment_type",
            "نوع السند": "payment_type",
            "account": "references.account",
            "الحساب": "references.account",
            "amount": "references.amount",
            "المبلغ": "references.amount",
            "description": "remarks",
        },
    },
    "Odoo": {
        "Item": {
            "default_code": "item_code",
            "internal reference": "item_code",
            "المرجع الداخلي": "item_code",
            "name": "item_name",
            "الاسم": "item_name",
            "list_price": "standard_rate",
            "sales price": "standard_rate",
            "standard_price": "valuation_rate",
            "cost": "valuation_rate",
            "barcode": "barcodes.barcode",
            "categ_id": "item_group",
            "uom_id": "stock_uom",
        },
        "Customer": {
            "name": "customer_name",
            "vat": "tax_id",
            "email": "email_id",
            "phone": "mobile_no",
            "mobile": "mobile_no",
        },
        "Supplier": {
            "name": "supplier_name",
            "vat": "tax_id",
            "email": "email_id",
            "phone": "mobile_no",
        },
        "Sales Invoice": {
            "name": "po_no",
            "number": "po_no",
            "invoice_date": "posting_date",
            "partner_id": "customer",
            "invoice_line_ids/product_id": "items.item_code",
            "invoice_line_ids/name": "items.item_name",
            "invoice_line_ids/quantity": "items.qty",
            "invoice_line_ids/price_unit": "items.rate",
        },
        "Journal Entry": {
            "name": "cheque_no",
            "date": "posting_date",
            "ref": "user_remark",
            "line_ids/account_id": "accounts.account",
            "line_ids/debit": "accounts.debit_in_account_currency",
            "line_ids/credit": "accounts.credit_in_account_currency",
            "line_ids/partner_id": "accounts.party",
        },
        "Vouchers Entry": {
            "name": "reference_no",
            "date": "posting_date",
            "payment_type": "payment_type",
            "journal_id": "mode_of_payment",
            "line_ids/account_id": "references.account",
            "line_ids/amount": "references.amount",
            "ref": "remarks",
        },
    },
}

# Candidate join key pairs (parent_col, child_col) when merging a 2-file export (e.g. Daftra)
_JOIN_KEY_PAIRS = (
    ("invoiceno", "no"),
    ("purchaseorderno", "no"),
    ("no", "no"),
    ("number", "no"),
    ("clientnumber", "clientnumber"),
    ("suppliernumber", "suppliernumber"),
    ("invoice_id", "invoice_id"),
    ("id", "invoice_id"),
    ("client_id", "client_id"),
    ("id", "client_id"),
    ("supplier_id", "supplier_id"),
    ("id", "supplier_id"),
    ("purchase_order_id", "purchase_order_id"),
    ("id", "purchase_order_id"),
    ("id", "parent_id"),
    ("id", "id"),
)


def clean_cell(value) -> str:
    """Normalize a CSV/Excel cell value, stripping UTF-8 BOM and surrounding quotes."""
    if value is None:
        return ""
    if isinstance(value, float) and value != value:  # NaN check
        return ""
    text = str(value).replace("\ufeff", "").strip()
    if len(text) >= 2 and text.startswith('"') and text.endswith('"'):
        text = text[1:-1].strip()
    return text


def normalize_numeric_id(value) -> str:
    """Convert scientific-notation IDs (e.g. VAT/CR/Barcode from Excel) to clean integer strings."""
    text = clean_cell(value)
    if not text:
        return ""
    if re.fullmatch(r"[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?", text):
        try:
            d = Decimal(text)
            if d == d.to_integral_value():
                return format(d.quantize(Decimal(1)), "f")
        except Exception:
            pass
    return text


def parse_date_str(value) -> str | None:
    """Parse common date formats (YYYY-MM-DD, DD/MM/YYYY, MM/DD/YYYY) to YYYY-MM-DD."""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    text = clean_cell(value)
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def get_source_preset_mapping(source_system: str, doctype: str, file_columns: list[str]) -> dict[str, str]:
    """Return preset column mappings for the given source_system and target doctype."""
    if not source_system or source_system == "General / ERPNext":
        return {}
    sys_presets = SOURCE_PRESETS.get(source_system, {})
    dt_presets = sys_presets.get(doctype, {})
    if not dt_presets:
        return {}

    lowered_presets = {k.lower().strip(): v for k, v in dt_presets.items()}
    result = {}
    for col in file_columns:
        raw_key = clean_cell(col).lower()
        is_child_col = raw_key.startswith("child.")
        key = raw_key[6:] if is_child_col else raw_key
        if raw_key in lowered_presets:
            result[col] = lowered_presets[raw_key]
        elif key in lowered_presets:
            target = lowered_presets[key]
            # If this came from the secondary child file, prefer child-table target when available
            if is_child_col and "." not in target and f"items.{target}" in lowered_presets.values():
                target = f"items.{target}"
            result[col] = target
    return result


def merge_parent_child_files(main_data: dict, child_data: dict) -> dict:
    """Merge a 2-file export (main + child CSV/Excel) by matching parent ID to child foreign key.

    Produces flat denormalized rows (one row per child item, carrying parent columns)
    so the standard preview, mapping, AI matching, and grouped import pipeline works uniformly.
    """
    main_headers = main_data.get("headers") or []
    main_rows = main_data.get("rows") or []
    child_headers = child_data.get("headers") or []
    child_rows = child_data.get("rows") or []

    if not child_rows:
        return main_data

    main_lower = {clean_cell(h).lower(): idx for idx, h in enumerate(main_headers)}
    child_lower = {clean_cell(h).lower(): idx for idx, h in enumerate(child_headers)}

    parent_idx = None
    child_fk_idx = None
    for pk, ck in _JOIN_KEY_PAIRS:
        if pk in main_lower and ck in child_lower:
            parent_idx = main_lower[pk]
            child_fk_idx = child_lower[ck]
            break

    # Fallback: match any identical column name between parent and child
    if parent_idx is None:
        for h_low, idx in main_lower.items():
            if h_low in child_lower:
                parent_idx = idx
                child_fk_idx = child_lower[h_low]
                break

    if parent_idx is None or child_fk_idx is None:
        # Fallback: cannot auto-join without matching key columns; return main data untouched
        return main_data

    # Prefix colliding child headers so they remain distinct in mapping
    main_set = {h.lower().strip() for h in main_headers}
    child_col_names = []
    for ch in child_headers:
        if ch.lower().strip() in main_set:
            child_col_names.append(f"child.{ch}")
        else:
            child_col_names.append(ch)

    children_by_parent = {}
    for crow in child_rows:
        fk = clean_cell(crow[child_fk_idx]) if child_fk_idx < len(crow) else ""
        if fk:
            children_by_parent.setdefault(fk, []).append(crow)

    merged_headers = list(main_headers) + child_col_names
    merged_rows = []
    empty_child = [""] * len(child_headers)

    for mrow in main_rows:
        pid = clean_cell(mrow[parent_idx]) if parent_idx < len(mrow) else ""
        matched_children = children_by_parent.get(pid, [])
        if not matched_children:
            merged_rows.append(list(mrow) + empty_child)
        else:
            for crow in matched_children:
                merged_rows.append(list(mrow) + list(crow))

    return {
        "headers": merged_headers,
        "main_col_count": len(main_headers),
        "rows": merged_rows,
        "total_rows": len(merged_rows),
        "file_name": f"{main_data.get('file_name', 'main')} + {child_data.get('file_name', 'child')}",
        "file_type": main_data.get("file_type", "csv"),
    }


def _normalize_payment_type(val: str) -> str:
    """Normalize Arabic/English voucher payment types to Vouchers Entry options."""
    v = clean_cell(val).lower()
    if v in ("receive", "receipt", "قبض", "سند قبض", "إيراد", "in"):
        return "Receive"
    if v in ("pay", "payment", "صرف", "سند صرف", "مصروف", "out"):
        return "Pay"
    if v in ("internal transfer", "transfer", "تحويل", "تحويل داخلي"):
        return "Internal Transfer"
    return val


def group_rows_into_documents(
    headers: list[str],
    rows: list[list],
    mapping: dict[str, str],
    ignore_empty_values: bool = True,
    doctype_autoname: str = "",
    remote_doctype: str = "",
    entity_resolutions: dict | None = None,
    default_values: dict | None = None,
) -> list[tuple[int, dict]]:
    """Build grouped documents from flat rows (merging multi-line invoices, journals, vouchers).

    Returns a list of (first_excel_row_num, doc_dict) tuples.
    If rows have no child-table fields or no grouping key, each row becomes its own document.
    """
    resolutions = entity_resolutions or {}
    item_map = resolutions.get("Item") or {}
    account_map = resolutions.get("Account") or {}
    customer_map = resolutions.get("Customer") or {}
    supplier_map = resolutions.get("Supplier") or {}

    has_child_fields = any(v and "." in v for v in mapping.values())
    skip_name = bool(doctype_autoname)

    # Fields that identify the same parent document across consecutive/multiple rows
    group_key_candidates = ("name", "po_no", "bill_no", "reference_no", "cheque_no", "title")

    parsed_rows = []
    for idx, row in enumerate(rows):
        excel_row = idx + 2
        parent_data = {}
        child_data = {}

        for col_idx, header in enumerate(headers):
            target = mapping.get(header)
            if not target:
                continue
            if skip_name and target == "name":
                continue

            value = row[col_idx] if col_idx < len(row) else ""
            if ignore_empty_values and (value == "" or value is None):
                continue

            # Clean & normalize special field types
            if target.endswith("posting_date") or target.endswith("due_date"):
                parsed_d = parse_date_str(value)
                if parsed_d:
                    value = parsed_d
            elif target in ("tax_id", "barcodes.barcode"):
                value = normalize_numeric_id(value)
            elif target == "payment_type" and remote_doctype == "Vouchers Entry":
                value = _normalize_payment_type(str(value))

            # Apply AI/Manual entity resolutions
            if target in ("item_code", "items.item_code") and str(value) in item_map:
                res = item_map[str(value)]
                if res.get("action") == "map" and res.get("target"):
                    value = res["target"]
            elif target in ("accounts.account", "references.account", "paid_from", "paid_to") and str(value) in account_map:
                res = account_map[str(value)]
                if res.get("action") == "map" and res.get("target"):
                    value = res["target"]
            elif target == "customer" and str(value) in customer_map:
                res = customer_map[str(value)]
                if res.get("action") == "map" and res.get("target"):
                    value = res["target"]
            elif target == "supplier" and str(value) in supplier_map:
                res = supplier_map[str(value)]
                if res.get("action") == "map" and res.get("target"):
                    value = res["target"]

            if "." in target:
                table_fn, child_fn = target.split(".", 1)
                child_data.setdefault(table_fn, {})[child_fn] = value
            else:
                parent_data[target] = value

        # Also support mapping item_name when item_code was resolved from item_name
        for table_fn, cfields in child_data.items():
            if "item_name" in cfields and not cfields.get("item_code"):
                iname = str(cfields["item_name"])
                if iname in item_map and item_map[iname].get("action") == "map" and item_map[iname].get("target"):
                    cfields["item_code"] = item_map[iname]["target"]

        if not parent_data and not child_data:
            continue

        # Apply user-provided default values for missing/empty required fields
        if default_values:
            for dfn, dval in default_values.items():
                if dval not in (None, "") and not parent_data.get(dfn):
                    parent_data[dfn] = dval

        parsed_rows.append((excel_row, parent_data, child_data))

    if not has_child_fields:
        return [(erow, pdata) for erow, pdata, _ in parsed_rows]

    # Group rows sharing a non-empty parent key
    grouped: list[tuple[int, dict]] = []
    key_to_idx: dict[str, int] = {}

    for erow, pdata, cdata in parsed_rows:
        gkey = None
        for k in group_key_candidates:
            if pdata.get(k):
                gkey = f"{k}:{pdata[k]}"
                break

        if gkey and gkey in key_to_idx:
            existing_doc = grouped[key_to_idx[gkey]][1]
            for table_fn, cfields in cdata.items():
                if any(v for v in cfields.values()):
                    existing_doc.setdefault(table_fn, []).append(cfields)
        else:
            doc_dict = dict(pdata)
            for table_fn, cfields in cdata.items():
                if any(v for v in cfields.values()):
                    doc_dict.setdefault(table_fn, []).append(cfields)
            if gkey:
                key_to_idx[gkey] = len(grouped)
            grouped.append((erow, doc_dict))

    return grouped
