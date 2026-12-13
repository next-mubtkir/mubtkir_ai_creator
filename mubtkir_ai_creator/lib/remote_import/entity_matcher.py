"""AI Entity Matcher — fuzzy + LLM matching for Items, Accounts, Customers, and Suppliers with Alias Memory."""

from difflib import SequenceMatcher
import json
import re

import frappe

from mubtkir_ai_creator.lib.client import FrappeSiteClient
from mubtkir_ai_creator.lib.remote_import.mapping import _normalize_arabic
from mubtkir_ai_creator.lib.remote_import.preview import parse_file, parse_google_sheet
from mubtkir_ai_creator.lib.remote_import.source_adapters import clean_cell, merge_parent_child_files

_ENTITY_CONFIG = {
    "Item": {
        "fields": ["name", "item_code", "item_name"],
        "label_field": "item_name",
        "key_field": "item_code",
        "mapping_targets": ("item_code", "items.item_code", "items.item_name", "items.description"),
    },
    "Account": {
        "fields": ["name", "account_name", "account_number"],
        "label_field": "account_name",
        "key_field": "name",
        "mapping_targets": ("accounts.account", "references.account", "paid_from", "paid_to"),
    },
    "Customer": {
        "fields": ["name", "customer_name"],
        "label_field": "customer_name",
        "key_field": "name",
        "mapping_targets": ("customer",),
    },
    "Supplier": {
        "fields": ["name", "supplier_name"],
        "label_field": "supplier_name",
        "key_field": "name",
        "mapping_targets": ("supplier",),
    },
}


def extract_source_entities(file_url, mapping, target_doctype, child_file_url=None, google_sheet_url=None):
    """Extract unique non-empty source values from the uploaded file for a given target entity."""
    if isinstance(mapping, str):
        mapping = json.loads(mapping or "{}")

    cfg = _ENTITY_CONFIG.get(target_doctype)
    if not cfg:
        return []

    if google_sheet_url or (file_url and "docs.google.com/spreadsheets" in str(file_url)):
        data = parse_google_sheet(google_sheet_url or file_url)
    else:
        data = parse_file(file_url=file_url)

    if child_file_url:
        child_data = parse_file(file_url=child_file_url)
        data = merge_parent_child_files(data, child_data)

    headers = data.get("headers") or []
    rows = data.get("rows") or []

    target_cols = [
        idx for idx, h in enumerate(headers)
        if mapping.get(h) in cfg["mapping_targets"]
    ]
    if not target_cols:
        return []

    seen = set()
    values = []
    for row in rows:
        for col_idx in target_cols:
            if col_idx >= len(row):
                continue
            val = clean_cell(row[col_idx])
            if val and val not in seen:
                seen.add(val)
                values.append(val)
    return values


def _fetch_remote_entities(client_site, target_doctype):
    """Fetch existing records from the remote client site for matching."""
    cfg = _ENTITY_CONFIG[target_doctype]
    client = FrappeSiteClient(client_site)
    filters = {"is_group": 0} if target_doctype == "Account" else None
    resp = client.get_list(
        target_doctype,
        fields=cfg["fields"],
        filters=filters,
        limit=2000,
    )
    records = resp.get("data") or []
    out = []
    for rec in records:
        key = rec.get(cfg["key_field"]) or rec.get("name")
        label = rec.get(cfg["label_field"]) or key
        if key:
            out.append({
                "value": key,
                "label": label,
                "display": f"{key} — {label}" if label and label != key else key,
                "norm_key": _normalize_arabic(str(key)),
                "norm_label": _normalize_arabic(str(label)),
            })
    return out


def _llm_match_batch(target_doctype, items_with_candidates):
    """Use configured LLM to pick the best remote match from top fuzzy candidates."""
    if not items_with_candidates:
        return {}
    try:
        from mubtkir_ai_creator.lib.llm import chat

        prompt_items = []
        for src, cands in items_with_candidates:
            prompt_items.append({
                "source": src,
                "candidates": [{"value": c["value"], "label": c["label"]} for c in cands[:8]],
            })

        system = (
            "أنت مساعد مطابقة بيانات محاسبية ومخزنية لنظام ERPNext. "
            "أرجع JSON فقط (مصفوفة objects) بدون أي نص إضافي. "
            'كل عنصر: {"source": "...", "match": "<value من candidates أو null>", "confidence": 0-100, "reason": "سبب مختصر"}'
        )
        user_msg = (
            f"طابق هذه القيم ({target_doctype}) من نظام قديم مع أقرب قيمة في ERPNext من قائمة candidates:\n"
            + json.dumps(prompt_items, ensure_ascii=False)
        )
        res = chat([{"role": "user", "content": user_msg}], system=system, heavy=True)
        text = (res.get("text") or "").strip()
        m = re.search(r"\[.*\]", text, re.S)
        if not m:
            return {}
        parsed = json.loads(m.group(0))
        return {
            entry["source"]: {
                "match": entry.get("match"),
                "confidence": int(entry.get("confidence") or 0),
                "reason": entry.get("reason") or "",
            }
            for entry in parsed
            if isinstance(entry, dict) and entry.get("source")
        }
    except Exception:
        return {}


def match_entities(client_site, target_doctype, source_values, source_system="Daftra", use_ai=True):
    """Match source values against remote records using Alias Memory -> Exact -> Fuzzy -> AI.

    Returns:
        {
            "target_doctype": str,
            "remote_options": [{"value": str, "label": str, "display": str}],
            "matches": [
                {
                    "source": str,
                    "target": str | None,
                    "confidence": int,
                    "method": "alias" | "exact" | "fuzzy" | "ai" | "unmatched",
                    "action": "map" | "create" | "skip",
                    "reason": str,
                }
            ]
        }
    """
    if target_doctype not in _ENTITY_CONFIG:
        frappe.throw(f"Unsupported entity matching doctype: {target_doctype}")

    remote_entities = _fetch_remote_entities(client_site, target_doctype)

    # 1. Load saved aliases
    alias_rows = frappe.get_all(
        "AI Import Alias",
        filters={
            "client_site": client_site,
            "target_doctype": target_doctype,
        },
        fields=["source_value", "target_value", "confidence"],
    )
    alias_map = {r.source_value: r for r in alias_rows}

    # Lookups for exact match
    by_exact = {}
    by_norm = {}
    for ent in remote_entities:
        by_exact[ent["value"].lower().strip()] = ent["value"]
        by_exact[ent["label"].lower().strip()] = ent["value"]
        if ent["norm_key"]:
            by_norm[ent["norm_key"]] = ent["value"]
        if ent["norm_label"]:
            by_norm[ent["norm_label"]] = ent["value"]

    results = []
    needs_ai = []

    for src in source_values:
        src_clean = clean_cell(src)
        if not src_clean:
            continue

        # Check Alias Memory first
        if src_clean in alias_map:
            al = alias_map[src_clean]
            results.append({
                "source": src_clean,
                "target": al.target_value,
                "confidence": int(al.confidence or 100),
                "method": "alias",
                "action": "map",
                "reason": "محفوظ من مطابقة سابقة",
            })
            continue

        # Exact / Normalized Arabic match
        src_low = src_clean.lower()
        src_norm = _normalize_arabic(src_clean)
        exact_target = by_exact.get(src_low) or by_norm.get(src_norm)
        if exact_target:
            results.append({
                "source": src_clean,
                "target": exact_target,
                "confidence": 100,
                "method": "exact",
                "action": "map",
                "reason": "تطابق مباشر",
            })
            continue

        # Fuzzy ranking
        scored = []
        for ent in remote_entities:
            score = max(
                SequenceMatcher(None, src_low, ent["value"].lower()).ratio(),
                SequenceMatcher(None, src_low, ent["label"].lower()).ratio(),
                SequenceMatcher(None, src_norm, ent["norm_label"]).ratio() if src_norm and ent["norm_label"] else 0,
            )
            if score >= 0.35:
                scored.append((score, ent))
        scored.sort(key=lambda x: x[0], reverse=True)
        top_cands = [x[1] for x in scored[:8]]
        top_score = int(round(scored[0][0] * 100)) if scored else 0

        if top_score >= 88 and top_cands:
            results.append({
                "source": src_clean,
                "target": top_cands[0]["value"],
                "confidence": top_score,
                "method": "fuzzy",
                "action": "map",
                "reason": "تشابه نصي عالٍ",
            })
        else:
            idx = len(results)
            results.append({
                "source": src_clean,
                "target": top_cands[0]["value"] if (top_cands and top_score >= 55) else None,
                "confidence": top_score,
                "method": "fuzzy" if (top_cands and top_score >= 55) else "unmatched",
                "action": "map" if (top_cands and top_score >= 55) else "skip",
                "reason": "بحاجة لمراجعة" if top_cands else "لم يُعثر على تطابق قريب",
            })
            if use_ai and remote_entities:
                cands_for_ai = top_cands if top_cands else remote_entities[:8]
                needs_ai.append((idx, src_clean, cands_for_ai))

    # 2. Batch LLM semantic matching for ambiguous/unmatched items (max 25 per batch)
    if use_ai and needs_ai:
        for i in range(0, len(needs_ai), 25):
            chunk = needs_ai[i:i + 25]
            ai_out = _llm_match_batch(target_doctype, [(s, c) for _, s, c in chunk])
            for idx, src_clean, _ in chunk:
                ai_res = ai_out.get(src_clean)
                if ai_res and ai_res.get("match"):
                    conf = ai_res.get("confidence", 0)
                    results[idx]["target"] = ai_res["match"]
                    results[idx]["confidence"] = conf
                    results[idx]["method"] = "ai"
                    results[idx]["action"] = "map" if conf >= 50 else "skip"
                    results[idx]["reason"] = ai_res.get("reason") or "اقتراح الذكاء الاصطناعي"

    return {
        "target_doctype": target_doctype,
        "remote_options": [{"value": e["value"], "label": e["label"], "display": e["display"]} for e in remote_entities],
        "matches": results,
    }


def save_entity_aliases(client_site, source_system, target_doctype, resolutions):
    """Persist user-confirmed entity mappings in AI Import Alias."""
    if isinstance(resolutions, str):
        resolutions = json.loads(resolutions or "[]")

    saved = 0
    for row in resolutions:
        src = clean_cell(row.get("source"))
        tgt = clean_cell(row.get("target"))
        action = row.get("action") or "map"
        if action != "map" or not src or not tgt:
            continue

        existing = frappe.db.get_value(
            "AI Import Alias",
            {
                "client_site": client_site,
                "target_doctype": target_doctype,
                "source_value": src,
            },
            "name",
        )
        if existing:
            frappe.db.set_value("AI Import Alias", existing, {
                "target_value": tgt,
                "source_system": source_system or "Daftra",
                "confidence": int(row.get("confidence") or 100),
            })
        else:
            frappe.get_doc({
                "doctype": "AI Import Alias",
                "client_site": client_site,
                "source_system": source_system or "Daftra",
                "target_doctype": target_doctype,
                "source_value": src,
                "target_value": tgt,
                "confidence": int(row.get("confidence") or 100),
            }).insert(ignore_permissions=True)
        saved += 1

    frappe.db.commit()
    return {"saved": saved}
