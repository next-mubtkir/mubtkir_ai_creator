"""Multi-Stage Migration Runner — executes configured stages in strict dependency order."""

import json

import frappe

from mubtkir_ai_creator.lib.remote_import.importer import run_import
from mubtkir_ai_creator.lib.remote_import.mapping import auto_map
from mubtkir_ai_creator.lib.remote_import.preview import preview_data, validate_data

STAGE_ORDER = [
    ("Item", "Item", False),
    ("Customer", "Customer", False),
    ("Supplier", "Supplier", False),
    ("Purchase Invoice", "Purchase Invoice", False),
    ("Purchase Return", "Purchase Invoice", True),
    ("Sales Invoice", "Sales Invoice", False),
    ("Sales Return", "Sales Invoice", True),
    ("Journal Entry", "Journal Entry", False),
    ("Vouchers Entry", "Vouchers Entry", False),
]


def preview_and_map_stages(client_site, stages, source_system="Daftra"):
    """Preview and auto-map each configured stage."""
    if isinstance(stages, str):
        stages = json.loads(stages or "[]")

    results = []
    for st in stages:
        stage_key = st.get("stage")
        target_doctype = st.get("remote_doctype") or stage_key
        main_file = st.get("main_file")
        child_file = st.get("child_file") or None
        if not main_file:
            continue

        prev = preview_data(main_file, limit=5, child_file_url=child_file)
        mapped = auto_map(client_site, target_doctype, prev["headers"], source_system=source_system)
        results.append({
            "stage": stage_key,
            "remote_doctype": target_doctype,
            "is_return": bool(st.get("is_return")),
            "main_file": main_file,
            "child_file": child_file,
            "file_data": prev,
            "mapping": mapped,
        })
    return results


def validate_multi_stages(client_site, stages, entity_resolutions=None):
    """Run pre-flight validation across all configured stages."""
    if isinstance(stages, str):
        stages = json.loads(stages or "[]")
    if isinstance(entity_resolutions, str) and entity_resolutions:
        entity_resolutions = json.loads(entity_resolutions)

    summary = []
    total_warnings = 0
    for st in stages:
        main_file = st.get("main_file")
        if not main_file:
            continue
        res = validate_data(
            file_url=main_file,
            mapping=st.get("mapping") or {},
            client_site=client_site,
            doctype=st.get("remote_doctype") or st.get("stage"),
            child_file_url=st.get("child_file") or None,
            entity_resolutions=entity_resolutions,
        )
        total_warnings += res.get("warnings_count", 0)
        summary.append({
            "stage": st.get("stage"),
            "remote_doctype": st.get("remote_doctype") or st.get("stage"),
            "total_rows": res.get("total_rows", 0),
            "warnings_count": res.get("warnings_count", 0),
            "warnings": res.get("warnings", []),
        })
    return {"total_warnings": total_warnings, "stages": summary}


def run_multi_import(
    client_site,
    source_system,
    import_type,
    stages,
    options=None,
    entity_resolutions=None,
):
    """Create and execute AI Remote Import jobs sequentially in dependency order."""
    if isinstance(stages, str):
        stages = json.loads(stages or "[]")
    if isinstance(options, str):
        options = json.loads(options or "{}")
    if isinstance(entity_resolutions, str) and entity_resolutions:
        entity_resolutions = json.loads(entity_resolutions)

    options = options or {}
    stage_by_key = {s.get("stage"): s for s in stages if s.get("main_file")}

    ordered = []
    for stage_key, target_dt, is_return in STAGE_ORDER:
        if stage_key in stage_by_key:
            st = dict(stage_by_key[stage_key])
            st["remote_doctype"] = target_dt
            st["is_return"] = is_return
            ordered.append(st)

    created_imports = []
    for st in ordered:
        doc_data = {
            "doctype": "AI Remote Import",
            "client_site": client_site,
            "source_system": source_system or "Daftra",
            "remote_doctype": st["remote_doctype"],
            "import_type": import_type or "Insert",
            "source_file": st["main_file"],
            "child_source_file": st.get("child_file") or "",
            "source_file_name": st["main_file"].split("/")[-1],
            "column_mapping": json.dumps(st.get("mapping") or {}, ensure_ascii=False),
            "default_values": json.dumps(st.get("default_values") or {}, ensure_ascii=False),
            "entity_resolutions": json.dumps(entity_resolutions or {}, ensure_ascii=False),
            "batch_size": int(options.get("batch_size") or 200),
            "total_rows": int((st.get("file_data") or {}).get("total_rows") or 0),
            "submit_after_import": int(bool(options.get("submit_after_import"))),
            "skip_failed_rows": int(bool(options.get("skip_failed_rows", True))),
            "send_emails": int(bool(options.get("send_emails"))),
            "ignore_empty_values": int(bool(options.get("ignore_empty_values", True))),
            "ignore_link_validation": int(bool(options.get("ignore_link_validation"))),
            "update_child_tables": int(bool(options.get("update_child_tables"))),
            "import_attachments": int(bool(options.get("import_attachments"))),
            "run_as_background_job": 0,  # Sequential execution inside multi-stage runner
        }
        imp_doc = frappe.get_doc(doc_data).insert(ignore_permissions=True)
        frappe.db.commit()
        created_imports.append({"stage": st["stage"], "name": imp_doc.name, "remote_doctype": st["remote_doctype"]})

    # Execute sequentially so Items/Customers/Suppliers exist before Invoices
    if options.get("run_as_background_job", True):
        frappe.enqueue(
            "mubtkir_ai_creator.lib.remote_import.multi_import._execute_stage_sequence",
            queue="long",
            timeout=7200,
            import_list=created_imports,
        )
        return {"queued": True, "imports": created_imports}
    else:
        _execute_stage_sequence(created_imports)
        return {"queued": False, "imports": created_imports}


def _execute_stage_sequence(import_list):
    for item in import_list:
        try:
            run_import(item["name"])
        except Exception as e:
            frappe.log_error(f"Multi-stage import failed for {item['name']}: {e}", "Multi Import")
