frappe.pages["remote-import"].on_page_load = function (wrapper) {
    const page = frappe.ui.make_app_page({
        parent: wrapper,
        title: __("Remote Import"),
        single_column: true,
    });
    page.main.addClass("remote-import-page");
    new RemoteImportPage(page);
};

class RemoteImportPage {
    constructor(page) {
        this.page = page;
        this.wrapper = page.main;
        this.current_step = 0;
        this.steps = [
            { key: "connect", label: __("Connect") },
            { key: "upload", label: __("Upload") },
            { key: "mapping", label: __("Mapping") },
            { key: "preview", label: __("Preview") },
            { key: "import", label: __("Import") },
        ];
        this.client_site = null;
        this.source_system = "General / ERPNext";
        this.import_mode = "Single DocType";
        this.remote_doctype = null;
        this.connection_info = null;
        this.file_url = null;
        this.child_file_url = null;
        this.child_file_name = null;
        this.file_data = null;
        this.meta = null;
        this.mapping = {};
        this.default_values = {};
        this.entity_resolutions = {};
        this.multi_stages = {};
        this.multi_stage_list = [];
        this.active_stage_idx = 0;
        this.multi_imports = [];
        this.import_doc = null;
        this.setup_actions();
        this.render();
    }

    setup_actions() {
        this.page.set_primary_action(__("Dashboard"), () => this.show_dashboard(), "chart-line");
        this.page.set_secondary_action(__("Import History"), () => frappe.set_route("List", "AI Import Log"));
    }

    render() {
        this.wrapper.html("");
        this.render_steps();
        this.render_step_content();
    }

    render_steps() {
        const html = this.steps.map((s, i) => {
            let cls = i === this.current_step ? "active" : i < this.current_step ? "completed" : "";
            return `<div class="ri-step ${cls}" data-step="${i}">
                <span class="ri-step-num">${i < this.current_step ? "✓" : i + 1}</span>
                <span>${s.label}</span>
            </div>`;
        }).join("");
        this.wrapper.append(`<div class="ri-steps">${html}</div>`);
    }

    render_step_content() {
        const container = $('<div class="ri-step-content"></div>').appendTo(this.wrapper);
        const step = this.steps[this.current_step];
        switch (step.key) {
            case "connect": this.render_connect_step(container); break;
            case "upload": this.render_upload_step(container); break;
            case "mapping": this.render_mapping_step(container); break;
            case "preview": this.render_preview_step(container); break;
            case "import": this.render_import_step(container); break;
        }
    }

    go_to_step(n) { this.current_step = n; this.render(); }
    next_step() { if (this.current_step < this.steps.length - 1) this.go_to_step(this.current_step + 1); }
    prev_step() { if (this.current_step > 0) this.go_to_step(this.current_step - 1); }

    // ─── Step 1: Connect ───
    render_connect_step(container) {
        const quick_doctypes = [
            "Item", "Customer", "Supplier",
            "Sales Invoice", "Purchase Invoice",
            "Journal Entry", "Vouchers Entry"
        ];
        const chips_html = quick_doctypes.map(dt =>
            `<button type="button" class="btn btn-xs btn-default ri-dt-chip" data-dt="${dt}" style="margin:2px">${dt}</button>`
        ).join("");

        const is_connected = this.connection_info?.status === "Connected";
        const is_multi = this.import_mode === "Multi-Stage Migration";

        container.html(`
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Select Client, Source System & Import Mode")}</div>
                <div class="ri-form-row">
                    <div id="ri-client-field"></div>
                    <div id="ri-source-system-field"></div>
                </div>
                <div class="ri-form-row">
                    <div id="ri-import-mode-field"></div>
                    <div id="ri-import-type-field"></div>
                </div>
                <div id="ri-single-doctype-wrap" style="${is_multi ? "display:none" : ""}">
                    <div class="ri-form-row">
                        <div id="ri-doctype-field"></div>
                    </div>
                    <div style="margin-top:8px">
                        <span style="font-size:12px;color:var(--text-muted);margin-inline-end:6px">${__("Quick Select")}:</span>
                        ${chips_html}
                    </div>
                </div>
                <div id="ri-multi-mode-hint" style="${is_multi ? "" : "display:none"};margin-top:10px;padding:10px 12px;background:var(--bg-light-gray);border-radius:var(--border-radius);font-size:12px;color:var(--text-muted)">
                    ✓ ${__("Multi-Stage Migration: You will attach files for all stages (Items, Customers, Suppliers, Invoices, Journals, Vouchers) in the next step without selecting a single DocType here.")}
                </div>
                <div id="ri-connection-result"></div>
            </div>
            <div class="ri-actions">
                <button class="btn btn-primary btn-sm" id="ri-btn-test">${__("Test Connection")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-next-1" ${is_connected ? "" : "disabled"}>${__("Next")} →</button>
            </div>
        `);

        this.client_control = frappe.ui.form.make_control({
            parent: container.find("#ri-client-field"),
            df: { fieldname: "client_site", fieldtype: "Link", options: "AI Client Site", label: __("Client Site"), reqd: 1, get_query: () => ({ filters: { is_active: 1 } }) },
            render_input: true,
        });
        if (this.client_site) this.client_control.set_value(this.client_site);

        this.source_system_control = frappe.ui.form.make_control({
            parent: container.find("#ri-source-system-field"),
            df: {
                fieldname: "source_system",
                fieldtype: "Select",
                label: __("Source System"),
                options: "General / ERPNext\nDaftra\nQoyod\nOdoo",
                default: this.source_system || "General / ERPNext",
                description: __("How the exported files are structured"),
            },
            render_input: true,
        });
        this.source_system_control.set_value(this.source_system || "General / ERPNext");

        this.import_mode_control = frappe.ui.form.make_control({
            parent: container.find("#ri-import-mode-field"),
            df: {
                fieldname: "import_mode",
                fieldtype: "Select",
                label: __("Import Mode"),
                options: "Single DocType\nMulti-Stage Migration",
                default: this.import_mode || "Single DocType",
            },
            render_input: true,
        });
        this.import_mode_control.set_value(this.import_mode || "Single DocType");
        this.import_mode_control.$input.on("change", () => {
            const mode = this.import_mode_control.get_value();
            this.import_mode = mode;
            const multi = mode === "Multi-Stage Migration";
            container.find("#ri-single-doctype-wrap").toggle(!multi);
            container.find("#ri-multi-mode-hint").toggle(multi);
        });

        this.doctype_control = frappe.ui.form.make_control({
            parent: container.find("#ri-doctype-field"),
            df: { fieldname: "remote_doctype", fieldtype: "Data", label: __("Remote DocType"), reqd: 1, description: __("Type to search available DocTypes") },
            render_input: true,
        });
        if (this.remote_doctype) this.doctype_control.set_value(this.remote_doctype);

        container.find(".ri-dt-chip").on("click", (e) => {
            const dt = $(e.currentTarget).data("dt");
            this.doctype_control.set_value(dt);
        });

        // Autocomplete — trigger on 1 char, preload on focus
        const _loadDT = (term) => {
            const client = this.client_control.get_value();
            if (!client) return;
            frappe.call({
                method: "mubtkir_ai_creator.api.importer.discover_doctypes",
                args: { client_site: client, search_term: term || "" },
                callback: (r) => {
                    if (!r.message) return;
                    const items = r.message.map(d => d.name);
                    this.doctype_control.awesomplete = this.doctype_control.awesomplete ||
                        new Awesomplete(this.doctype_control.$input[0], { minChars: 0, maxItems: 30 });
                    this.doctype_control.awesomplete.list = items;
                    this.doctype_control.awesomplete.evaluate();
                },
            });
        };
        this.doctype_control.$input.on("focus", () => { if (!this.doctype_control.get_value()) _loadDT(""); });
        this.doctype_control.$input.on("input", frappe.utils.debounce(() => {
            const v = this.doctype_control.get_value();
            if (v && v.length >= 1) _loadDT(v);
        }, 300));
        this.doctype_control.$input.on("blur", () => {
            setTimeout(() => {
                if (this.doctype_control && this.doctype_control.awesomplete) {
                    this.doctype_control.awesomplete.close();
                }
            }, 150);
        });
        this.doctype_control.$input.on("awesomplete-selectcomplete", () => {
            if (this.doctype_control && this.doctype_control.awesomplete) {
                this.doctype_control.awesomplete.close();
            }
        });
        $(document).off("click.ri_dt_close").on("click.ri_dt_close", (e) => {
            if (!$(e.target).closest("#ri-doctype-field").length && this.doctype_control && this.doctype_control.awesomplete) {
                this.doctype_control.awesomplete.close();
            }
        });

        this.import_type_control = frappe.ui.form.make_control({
            parent: container.find("#ri-import-type-field"),
            df: { fieldname: "import_type", fieldtype: "Select", label: __("Import Type"),
                  options: "Insert\nUpdate\nInsert if Missing\nUpdate if Exists\nSubmit\nCancel\nRename", default: "Insert" },
            render_input: true,
        });

        container.find("#ri-btn-test").on("click", () => this.test_connection(container));
        container.find("#ri-btn-next-1").on("click", () => {
            this.client_site = this.client_control.get_value();
            this.source_system = this.source_system_control.get_value() || "General / ERPNext";
            this.import_mode = this.import_mode_control.get_value() || "Single DocType";
            this.remote_doctype = this.doctype_control.get_value();
            this.import_type = this.import_type_control.get_value();
            if (!this.client_site) { frappe.msgprint(__("Please select a client")); return; }
            if (this.import_mode === "Single DocType" && !this.remote_doctype) {
                frappe.msgprint(__("Please select a DocType or switch Import Mode to Multi-Stage Migration"));
                return;
            }
            this.next_step();
        });
    }

    test_connection(container) {
        const client = this.client_control.get_value();
        if (!client) { frappe.msgprint(__("Please select a client first")); return; }
        const rd = container.find("#ri-connection-result");
        rd.html(`<div class="text-muted" style="padding:12px">${__("Testing connection...")}</div>`);
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.test_connection",
            args: { client_site: client },
            callback: (r) => {
                const info = r.message;
                this.connection_info = info;
                if (info.status === "Connected") {
                    rd.html(`<div class="ri-connection-status success"><span>✓</span><div>
                        <strong>${__("Connected")}</strong>
                        <div style="font-size:12px">${__("User")}: ${info.user} | ERPNext: ${info.versions?.erpnext||"—"} | Frappe: ${info.versions?.frappe||"—"} | ${__("Latency")}: ${info.latency_ms}ms</div>
                    </div></div>`);
                    container.find("#ri-btn-next-1").prop("disabled", false);
                } else {
                    rd.html(`<div class="ri-connection-status error"><span>✗</span><div>
                        <strong>${__("Connection Failed")}</strong>
                        <div style="font-size:12px">${info.error||""}</div>
                    </div></div>`);
                }
            },
        });
    }

    // ─── Step 2: Upload ───
    render_upload_step(container) {
        if (this.import_mode === "Multi-Stage Migration") {
            this.render_multi_upload_step(container);
            return;
        }

        const child_capable_doctypes = ["Sales Invoice", "Purchase Invoice", "Customer", "Supplier"];
        const show_child = this.source_system === "Daftra" && child_capable_doctypes.includes(this.remote_doctype);
        const show_gsheet = ["General / ERPNext", "Odoo"].includes(this.source_system || "General / ERPNext");
        if (!show_child) {
            this.child_file_url = null;
            this.child_file_name = null;
        }
        if (!show_gsheet && this.file_url === "__google_sheet__") {
            this.file_url = null;
            this.file_name = null;
            this.google_sheet_url = null;
        }

        container.html(`
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Upload Main Data File")} <span class="badge" style="margin-inline-start:8px">${frappe.utils.escape_html(this.source_system || "General / ERPNext")} — ${frappe.utils.escape_html(this.remote_doctype || "")}</span></div>
                <div id="ri-file-upload-area">
                    <div class="ri-upload-zone ${this.file_url ? "has-file" : ""}" id="ri-drop-zone" style="cursor:pointer">
                        <div style="font-size:36px;margin-bottom:8px">${this.file_url ? "✅" : "📁"}</div>
                        <div style="font-weight:600">${this.file_name ? frappe.utils.escape_html(this.file_name) : __("Click to select Main Excel or CSV file (Required)")}</div>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">.xlsx, .xls, .csv</div>
                    </div>
                </div>
                <div id="ri-child-upload-section" style="margin-top:16px;${show_child ? "" : "display:none"}">
                    <div class="ri-panel-title" style="font-size:13px">${__("Secondary Child Lines / Contacts File (Optional — for 2-file exports like Daftra)")}</div>
                    <div class="ri-upload-zone ${this.child_file_url ? "has-file" : ""}" id="ri-child-drop-zone" style="cursor:pointer;padding:16px">
                        <div style="font-weight:600">${this.child_file_name ? "✅ " + frappe.utils.escape_html(this.child_file_name) : __("Click to attach Secondary Child / Contacts file (Optional)")}</div>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">.xlsx, .xls, .csv</div>
                    </div>
                </div>
                <div id="ri-file-info" style="margin-top:12px"></div>
                <div id="ri-gsheet-section" style="${show_gsheet ? "" : "display:none"}">
                    <div style="margin:20px 0 8px;text-align:center;color:var(--text-muted);font-size:13px">— ${__("or")} —</div>
                    <div class="ri-panel-title" style="font-size:13px">${__("Google Sheet URL")}</div>
                    <div style="display:flex;gap:8px;align-items:center">
                        <input type="text" id="ri-gsheet-url" class="form-control input-sm" placeholder="https://docs.google.com/spreadsheets/d/..." style="flex:1">
                        <button class="btn btn-xs btn-default" id="ri-btn-load-gsheet">${__("Load")}</button>
                    </div>
                    <div id="ri-gsheet-info" style="margin-top:8px"></div>
                </div>
                <div style="margin-top:16px;text-align:center">
                    <button class="btn btn-xs btn-default" id="ri-btn-download-template">⬇ ${__("Download Import Template")}</button>
                </div>
            </div>
            <div class="ri-actions">
                <button class="btn btn-default btn-sm" id="ri-btn-prev-2">← ${__("Back")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-next-2" ${this.file_url ? "" : "disabled"}>${__("Next")} →</button>
            </div>
        `);

        container.find("#ri-child-drop-zone").on("click", () => {
            new frappe.ui.FileUploader({
                make_attachments_public: true,
                restrictions: { allowed_file_types: [".xlsx", ".xls", ".csv"] },
                on_success: (file_doc) => {
                    this.child_file_url = file_doc.file_url;
                    this.child_file_name = file_doc.file_name;
                    container.find("#ri-child-drop-zone").addClass("has-file").html(`
                        <div style="font-weight:600">✅ ${frappe.utils.escape_html(file_doc.file_name)}</div>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${__("Click to change child file")}</div>
                    `);
                },
            });
        });

        container.find("#ri-drop-zone").on("click", () => {
            new frappe.ui.FileUploader({
                make_attachments_public: true,
                restrictions: { allowed_file_types: [".xlsx", ".xls", ".csv"] },
                on_success: (file_doc) => {
                    this.file_url = file_doc.file_url;
                    this.file_name = file_doc.file_name;
                    container.find("#ri-drop-zone").addClass("has-file").html(`
                        <div style="font-size:36px;margin-bottom:8px">✅</div>
                        <div style="font-weight:600">${frappe.utils.escape_html(file_doc.file_name)}</div>
                        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${__("Click to change file")}</div>
                    `);
                    container.find("#ri-btn-next-2").prop("disabled", false);
                },
            });
        });

        container.find("#ri-btn-download-template").on("click", () => {
            window.open(`/api/method/mubtkir_ai_creator.api.importer.download_template?client_site=${encodeURIComponent(this.client_site)}&doctype=${encodeURIComponent(this.remote_doctype)}`);
        });
        container.find("#ri-btn-load-gsheet").on("click", () => {
            const url = container.find("#ri-gsheet-url").val();
            if (!url || !url.includes("docs.google.com/spreadsheets")) {
                frappe.msgprint(__("Please enter a valid Google Sheet URL"));
                return;
            }
            const info = container.find("#ri-gsheet-info");
            info.html(`<span class="text-muted">${__("Loading Google Sheet...")}</span>`);
            frappe.call({
                method: "mubtkir_ai_creator.api.importer.preview_google_sheet",
                args: { url: url, limit: 5 },
                callback: (r) => {
                    const d = r.message;
                    this.file_url = "__google_sheet__";
                    this.file_name = d.file_name;
                    this.google_sheet_url = url;
                    this.file_data = d;
                    container.find("#ri-drop-zone").addClass("has-file").html(`
                        <div style="font-size:36px;margin-bottom:8px">✅</div>
                        <div style="font-weight:600">${frappe.utils.escape_html(d.file_name)}</div>
                        <div style="font-size:12px;color:var(--text-muted)">${__("Google Sheet — {0} rows", [d.total_rows])}</div>
                    `);
                    info.html(`<span class="text-success">✓ ${__("Loaded {0} rows", [d.total_rows])}</span>`);
                    container.find("#ri-btn-next-2").prop("disabled", false);
                },
                error: () => { info.html(`<span class="text-danger">${__("Failed to load — make sure the sheet is public")}</span>`); },
            });
        });
        container.find("#ri-btn-prev-2").on("click", () => this.prev_step());
        container.find("#ri-btn-next-2").on("click", async () => {
            if (!this.file_url) { frappe.msgprint(__("Please upload a file first")); return; }
            frappe.dom.freeze(__("Loading metadata and preview..."));
            try {
                await this.load_metadata_and_preview();
                this.next_step();
            } catch (e) {
                frappe.msgprint({ title: __("Error"), message: (e && e.message) || __("Failed to load metadata or preview"), indicator: "red" });
            } finally {
                frappe.dom.unfreeze();
            }
        });
    }

    render_multi_upload_step(container) {
        const stages_def = [
            { stage: "Item", doctype: "Item", label: __("1. Items / Products"), has_child: false },
            { stage: "Customer", doctype: "Customer", label: __("2. Customers"), has_child: true, child_label: __("Customer Contacts (Optional)") },
            { stage: "Supplier", doctype: "Supplier", label: __("3. Suppliers"), has_child: true, child_label: __("Supplier Contacts (Optional)") },
            { stage: "Purchase Invoice", doctype: "Purchase Invoice", label: __("4. Purchase Invoices"), has_child: true, child_label: __("Purchase Items (Optional)") },
            { stage: "Purchase Return", doctype: "Purchase Invoice", label: __("5. Purchase Returns"), has_child: true, child_label: __("Purchase Return Items (Optional)"), is_return: true },
            { stage: "Sales Invoice", doctype: "Sales Invoice", label: __("6. Sales Invoices"), has_child: true, child_label: __("Sales Items (Optional)") },
            { stage: "Sales Return", doctype: "Sales Invoice", label: __("7. Sales Returns"), has_child: true, child_label: __("Sales Return Items (Optional)"), is_return: true },
            { stage: "Journal Entry", doctype: "Journal Entry", label: __("8. Journal Entries"), has_child: false },
            { stage: "Vouchers Entry", doctype: "Vouchers Entry", label: __("9. Vouchers Entry (Receipt / Payment)"), has_child: false },
        ];

        const is_daftra = this.source_system === "Daftra";
        const has_any = () => Object.values(this.multi_stages).some(s => s && s.main_file);

        const rows_html = stages_def.map(sd => {
            const cur = this.multi_stages[sd.stage] || {};
            const main_btn = cur.main_name
                ? `<span class="text-success">✅ ${frappe.utils.escape_html(cur.main_name)}</span>`
                : `<span class="text-muted">${__("Attach Main File")}</span>`;
            const child_cell = is_daftra
                ? (sd.has_child
                    ? `<button type="button" class="btn btn-xs btn-default ri-ms-upload-child" data-stage="${sd.stage}">
                            ${cur.child_name ? "✅ " + frappe.utils.escape_html(cur.child_name) : "📎 " + sd.child_label}
                       </button>`
                    : `<span class="text-muted" style="font-size:11px">—</span>`)
                : "";
            return `<tr>
                <td style="padding:8px;font-weight:600">${sd.label}</td>
                <td style="padding:8px">
                    <button type="button" class="btn btn-xs btn-default ri-ms-upload-main" data-stage="${sd.stage}" data-dt="${sd.doctype}" data-ret="${sd.is_return ? 1 : 0}">
                        📁 ${main_btn}
                    </button>
                    ${cur.main_file ? `<button type="button" class="btn btn-xs btn-link text-danger ri-ms-clear" data-stage="${sd.stage}">✕</button>` : ""}
                </td>
                ${is_daftra ? `<td style="padding:8px">${child_cell}</td>` : ""}
            </tr>`;
        }).join("");

        container.html(`
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Multi-Stage Migration Files")} <span class="badge" style="margin-inline-start:8px">${frappe.utils.escape_html(__(this.source_system || "Daftra"))}</span></div>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
                    ${__("Attach files for one or more stages below. They will be imported in strict dependency order.")}
                </div>
                <div style="overflow-x:auto;border:1px solid var(--border-color);border-radius:var(--border-radius)">
                    <table style="width:100%;font-size:13px;border-collapse:collapse">
                        <thead><tr style="background:var(--bg-light-gray)">
                            <th style="padding:8px">${__("Stage")}</th>
                            <th style="padding:8px">${__("Main File (.xlsx / .csv)")}</th>
                            ${is_daftra ? `<th style="padding:8px">${__("Secondary / Child File (Daftra)")}</th>` : ""}
                        </tr></thead>
                        <tbody>${rows_html}</tbody>
                    </table>
                </div>
            </div>
            <div class="ri-actions">
                <button class="btn btn-default btn-sm" id="ri-btn-prev-2">← ${__("Back")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-next-2" ${has_any() ? "" : "disabled"}>${__("Next")} →</button>
            </div>
        `);

        container.find(".ri-ms-upload-main").on("click", (e) => {
            const $btn = $(e.currentTarget);
            const stage = $btn.data("stage");
            const dt = $btn.data("dt");
            const is_ret = Boolean($btn.data("ret"));
            new frappe.ui.FileUploader({
                make_attachments_public: true,
                restrictions: { allowed_file_types: [".xlsx", ".xls", ".csv"] },
                on_success: (file_doc) => {
                    this.multi_stages[stage] = Object.assign(this.multi_stages[stage] || {}, {
                        stage, remote_doctype: dt, is_return: is_ret,
                        main_file: file_doc.file_url, main_name: file_doc.file_name,
                    });
                    this.render_multi_upload_step(container);
                },
            });
        });

        container.find(".ri-ms-upload-child").on("click", (e) => {
            const stage = $(e.currentTarget).data("stage");
            new frappe.ui.FileUploader({
                make_attachments_public: true,
                restrictions: { allowed_file_types: [".xlsx", ".xls", ".csv"] },
                on_success: (file_doc) => {
                    this.multi_stages[stage] = Object.assign(this.multi_stages[stage] || { stage }, {
                        child_file: file_doc.file_url, child_name: file_doc.file_name,
                    });
                    this.render_multi_upload_step(container);
                },
            });
        });

        container.find(".ri-ms-clear").on("click", (e) => {
            const stage = $(e.currentTarget).data("stage");
            delete this.multi_stages[stage];
            this.render_multi_upload_step(container);
        });

        container.find("#ri-btn-prev-2").on("click", () => this.prev_step());
        container.find("#ri-btn-next-2").on("click", async () => {
            if (!has_any()) { frappe.msgprint(__("Please attach at least one stage file")); return; }
            const stages_payload = Object.values(this.multi_stages).filter(s => s && s.main_file);
            frappe.dom.freeze(__("Loading metadata and preview..."));
            try {
                const resp = await frappe.call({
                    method: "mubtkir_ai_creator.api.importer.preview_multi_stages",
                    args: {
                        client_site: this.client_site,
                        stages: JSON.stringify(stages_payload),
                        source_system: this.source_system || "Daftra",
                    },
                });
                this.multi_stage_list = resp.message || [];
                this.active_stage_idx = 0;
                if (this.multi_stage_list.length) {
                    await this._activate_multi_stage(0);
                }
                this.next_step();
            } catch (e) {
                frappe.msgprint({ title: __("Error"), message: (e && e.message) || __("Failed to load metadata or preview"), indicator: "red" });
            } finally {
                frappe.dom.unfreeze();
            }
        });
    }

    async _activate_multi_stage(idx) {
        this.active_stage_idx = idx;
        const st = this.multi_stage_list[idx];
        if (!st) return;
        this.remote_doctype = st.remote_doctype;
        this.file_url = st.main_file;
        this.child_file_url = st.child_file || "";
        this.file_data = st.file_data;
        this.mapping = st.mapping || {};
        this.default_values = st.default_values || {};
        if (!st.meta) {
            const meta_resp = await frappe.call({
                method: "mubtkir_ai_creator.api.importer.get_doctype_meta",
                args: { client_site: this.client_site, doctype: st.remote_doctype },
            });
            st.meta = meta_resp.message;
        }
        this.meta = st.meta;
    }

    async load_metadata_and_preview() {
        const meta_resp = await frappe.call({ method: "mubtkir_ai_creator.api.importer.get_doctype_meta", args: { client_site: this.client_site, doctype: this.remote_doctype } });
        this.meta = meta_resp.message;
        if (this.file_url !== "__google_sheet__") {
            const preview_resp = await frappe.call({
                method: "mubtkir_ai_creator.api.importer.preview_file",
                args: { file_url: this.file_url, limit: 5, child_file_url: this.child_file_url || "" },
            });
            this.file_data = preview_resp.message;
        }
        const map_resp = await frappe.call({
            method: "mubtkir_ai_creator.api.importer.auto_map",
            args: {
                client_site: this.client_site,
                doctype: this.remote_doctype,
                file_columns: JSON.stringify(this.file_data.headers),
                source_system: this.source_system || "General / ERPNext",
            },
        });
        this.mapping = map_resp.message || {};
    }

    // ─── Step 3: Mapping ───
    render_mapping_step(container) {
        if (!this.meta || !this.file_data) {
            container.html(`<div class="text-muted">${__("Loading metadata...")}</div>`);
            this.load_metadata_and_preview().then(() => this.render_mapping_step(container));
            return;
        }

        const parent_opts = [{ value: "", label: __("— Skip —") }];
        for (const f of this.meta.fields) {
            const reqd = f.reqd ? " *" : "";
            const flabel = f.translated_label || __(f.label || f.fieldname);
            parent_opts.push({ value: f.fieldname, label: `${flabel}${reqd} (${__(f.fieldtype)})` });
        }

        const child_groups = [];
        for (const [table_fn, table_info] of Object.entries(this.meta.child_tables || {})) {
            const tlabel = __(table_info.label || table_fn);
            const gopts = [];
            for (const cf of table_info.fields) {
                const cflabel = cf.translated_label || __(cf.label || cf.fieldname);
                gopts.push({ value: `${table_fn}.${cf.fieldname}`, label: `↳ ${tlabel} → ${cflabel} (${__(cf.fieldtype)})` });
            }
            if (gopts.length) {
                child_groups.push({ label: `${tlabel} (${table_fn})`, options: gopts });
            }
        }

        const build_select_html = (mapped) => {
            const skip_opt = `<option value="" ${!mapped ? "selected" : ""}>${frappe.utils.escape_html(__("— Skip —"))}</option>`;
            let html = skip_opt;
            for (const grp of child_groups) {
                const ghtml = grp.options.map(o => `<option value="${o.value}" ${o.value===mapped?"selected":""}>${frappe.utils.escape_html(o.label)}</option>`).join("");
                html += `<optgroup label="${frappe.utils.escape_html(grp.label)}">${ghtml}</optgroup>`;
            }
            const phtml = parent_opts.slice(1).map(o => `<option value="${o.value}" ${o.value===mapped?"selected":""}>${frappe.utils.escape_html(o.label)}</option>`).join("");
            html += `<optgroup label="${frappe.utils.escape_html(__("Main Document Fields"))}">${phtml}</optgroup>`;
            return html;
        };

        const main_col_count = this.file_data.main_col_count || this.file_data.headers.length;
        const main_headers = this.file_data.headers.slice(0, main_col_count);
        const child_headers = this.file_data.headers.slice(main_col_count);

        const render_row = (h) => {
            const mapped = this.mapping[h] || "";
            return `<tr>
                <td style="font-weight:600">${frappe.utils.escape_html(h)}</td>
                <td class="ri-mapping-arrow">→</td>
                <td><select class="ri-mapping-select" data-source="${frappe.utils.escape_html(h)}">${build_select_html(mapped)}</select></td>
            </tr>`;
        };

        const main_rows_html = main_headers.map(render_row).join("");
        const child_rows_html = child_headers.length
            ? `<tr><td colspan="3" style="background:var(--bg-light-gray);font-weight:700;padding:10px 8px;color:var(--primary)">↳ ${__("Secondary / Child File Columns")}</td></tr>` +
              child_headers.map(render_row).join("")
            : "";
        const mapping_rows = main_rows_html + child_rows_html;

        container.html(`
            ${this.import_mode === "Multi-Stage Migration" && this.multi_stage_list.length ? `
                <div class="ri-panel" style="padding:10px 16px;margin-bottom:12px">
                    <span style="font-size:12px;color:var(--text-muted);margin-inline-end:8px">${__("Stage")}:</span>
                    ${this.multi_stage_list.map((s, idx) =>
                        `<button type="button" class="btn btn-xs ${idx === this.active_stage_idx ? "btn-primary" : "btn-default"} ri-stage-tab" data-idx="${idx}" style="margin:2px">${frappe.utils.escape_html(s.stage)}</button>`
                    ).join("")}
                </div>
            ` : ""}
            <div class="ri-panel">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
                    <div class="ri-panel-title" style="margin:0">${__("Field Mapping")} — ${frappe.utils.escape_html(this.remote_doctype || "")}</div>
                    <div style="display:flex;gap:8px;flex-wrap:wrap">
                        <button class="btn btn-xs btn-primary" id="ri-btn-ai-map-cols">✨ ${__("AI Auto-Map Columns")}</button>
                        <button class="btn btn-xs btn-default" id="ri-btn-load-mapping">${__("Load Mapping")}</button>
                        <button class="btn btn-xs btn-default" id="ri-btn-save-mapping">${__("Save Mapping")}</button>
                    </div>
                </div>
                <table class="ri-mapping-table">
                    <thead><tr><th style="width:35%">${__("File Column")}</th><th style="width:5%"></th><th style="width:60%">${__("Target Field")}</th></tr></thead>
                    <tbody>${mapping_rows}</tbody>
                </table>
                <div id="ri-unmapped-warning" style="margin-top:12px"></div>
                <div id="ri-default-values-wrap" style="margin-top:12px"></div>
            </div>
            <div class="ri-actions">
                <button class="btn btn-default btn-sm" id="ri-btn-prev-3">← ${__("Back")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-next-3">${__("Next")} →</button>
            </div>
        `);

        container.find(".ri-stage-tab").on("click", async (e) => {
            const idx = parseInt($(e.currentTarget).data("idx"), 10);
            if (this.multi_stage_list[this.active_stage_idx]) {
                this.multi_stage_list[this.active_stage_idx].mapping = this.mapping;
            }
            await this._activate_multi_stage(idx);
            this.render_mapping_step(container);
        });
        container.find(".ri-mapping-select").on("change", e => {
            this.mapping[$(e.target).data("source")] = $(e.target).val() || null;
            if (this.import_mode === "Multi-Stage Migration" && this.multi_stage_list[this.active_stage_idx]) {
                this.multi_stage_list[this.active_stage_idx].mapping = this.mapping;
            }
            this.check_unmapped(container);
        });
        container.find("#ri-btn-ai-map-cols").on("click", async () => {
            frappe.dom.freeze(__("Mapping columns with AI..."));
            try {
                const resp = await frappe.call({
                    method: "mubtkir_ai_creator.api.importer.ai_auto_map",
                    args: {
                        client_site: this.client_site,
                        doctype: this.remote_doctype,
                        file_columns: JSON.stringify(this.file_data.headers || []),
                        source_system: this.source_system || "General / ERPNext",
                        sample_rows: JSON.stringify((this.file_data.rows || []).slice(0, 2)),
                    },
                });
                this.mapping = resp.message || {};
                if (this.import_mode === "Multi-Stage Migration" && this.multi_stage_list[this.active_stage_idx]) {
                    this.multi_stage_list[this.active_stage_idx].mapping = this.mapping;
                }
                const count = Object.values(this.mapping).filter(Boolean).length;
                frappe.show_alert({ message: __("AI mapped {0} columns", [count]), indicator: "green" });
                this.render_mapping_step(container);
            } catch (e) {
                frappe.msgprint({ title: __("Error"), message: (e && e.message) || __("AI column mapping failed"), indicator: "red" });
            } finally {
                frappe.dom.unfreeze();
            }
        });
        container.find("#ri-btn-save-mapping").on("click", () => this.save_mapping_dialog());
        container.find("#ri-btn-load-mapping").on("click", () => this.load_mapping_dialog());
        container.find("#ri-btn-prev-3").on("click", () => this.prev_step());
        container.find("#ri-btn-next-3").on("click", () => {
            if (this._has_unmapped_required) {
                const missing_txt = (this._missing_required_labels || []).join("، ");
                const warnEl = container.find("#ri-unmapped-warning")[0];
                if (warnEl) warnEl.scrollIntoView({ behavior: "smooth", block: "center" });
                frappe.msgprint({
                    title: __("Cannot proceed"),
                    message: `${__("Please map or set default values for the following required fields")}:<br><strong style="color:var(--red-600)">${frappe.utils.escape_html(missing_txt)}</strong>`,
                    indicator: "red",
                });
                return;
            }
            this.next_step();
        });
        this.check_unmapped(container);
    }

    check_unmapped(container) {
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.get_unmapped_required",
            args: { client_site: this.client_site, doctype: this.remote_doctype, current_mapping: JSON.stringify(this.mapping) },
            callback: async (r) => {
                const unmapped = r.message || [];
                const w = container.find("#ri-unmapped-warning");
                const dv_wrap = container.find("#ri-default-values-wrap");
                const hard_required = unmapped.filter(f => !f.conditional);
                const conditional = unmapped.filter(f => f.conditional);

                const refresh_next_state = () => {
                    const still_missing = hard_required.filter(f => !this.default_values[f.fieldname]);
                    this._has_unmapped_required = still_missing.length > 0;
                    this._missing_required_labels = still_missing.map(f => f.translated_label || __(f.label || f.fieldname));
                    // Keep Next button clickable so clicking it alerts and highlights what is missing
                    container.find("#ri-btn-next-3").prop("disabled", false);

                    // Highlight missing required rows in red
                    dv_wrap.find("tbody tr[data-fn]").each((_, tr) => {
                        const $tr = $(tr);
                        const fn = $tr.data("fn");
                        const is_miss = !this.default_values[fn];
                        $tr.css("background", is_miss ? "rgba(220, 38, 38, 0.05)" : "");
                        $tr.find(".ri-dv-label").css("color", is_miss ? "var(--red-600)" : "");
                        $tr.find(".ri-dv-input").css("border-color", is_miss ? "var(--red-500)" : "");
                    });

                    let html = "";
                    if (still_missing.length) {
                        const fields = this._missing_required_labels.join("، ");
                        html += `<div class="text-danger" style="font-size:13px;margin-bottom:6px;font-weight:600">⚠ ${__("Unmapped required fields (map a column or pick a default below): {0}", [fields])}</div>`;
                    } else if (hard_required.length) {
                        html += `<div class="text-success" style="font-size:13px;margin-bottom:6px">✓ ${__("All missing required fields have default values")}</div>`;
                    }
                    if (conditional.length) {
                        const cfields = conditional.map(f => f.translated_label || __(f.label || f.fieldname)).join("، ");
                        html += `<div class="text-warning" style="font-size:13px">⚠ ${__("Conditionally required fields (may cause errors): {0}", [cfields])}</div>`;
                    }
                    if (!hard_required.length && !conditional.length) {
                        html = `<div class="text-success" style="font-size:13px">✓ ${__("All required fields are mapped")}</div>`;
                    }
                    w.html(html);
                };

                refresh_next_state();

                if (!hard_required.length) {
                    dv_wrap.html("");
                    return;
                }

                // Build Default Values table for required fields missing from the file
                const rows_html = hard_required.map(f => {
                    const cur_val = this.default_values[f.fieldname] || f.default || "";
                    if (cur_val && !this.default_values[f.fieldname]) {
                        this.default_values[f.fieldname] = cur_val;
                    }
                    const input_html = f.fieldtype === "Link" && f.options
                        ? `<select class="form-control input-xs ri-dv-input" data-fn="${frappe.utils.escape_html(f.fieldname)}" data-link-dt="${frappe.utils.escape_html(f.options)}">
                                <option value="">— ${__("Loading {0}...", [f.options])} —</option>
                           </select>`
                        : `<input type="text" class="form-control input-xs ri-dv-input" data-fn="${frappe.utils.escape_html(f.fieldname)}" value="${frappe.utils.escape_html(cur_val)}" placeholder="${__("Enter default value")}">`;
                    const flabel = f.translated_label || __(f.label || f.fieldname);
                    const fopt = __(f.options || f.fieldtype);
                    return `<tr data-fn="${frappe.utils.escape_html(f.fieldname)}">
                        <td class="ri-dv-label" style="padding:8px;font-weight:600">${frappe.utils.escape_html(flabel)} <span class="text-muted" style="font-size:11px">(${frappe.utils.escape_html(fopt)})</span></td>
                        <td style="padding:8px">${input_html}</td>
                    </tr>`;
                }).join("");

                dv_wrap.html(`
                    <div style="border:1px solid var(--border-color);border-radius:var(--border-radius);padding:10px 12px;background:var(--bg-light-gray)">
                        <div style="font-weight:600;font-size:13px;margin-bottom:6px">${__("Default Values for Missing Required Fields")}</div>
                        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">${__("Select a default value to apply automatically when a field is not in the file.")}</div>
                        <table style="width:100%;font-size:13px;border-collapse:collapse;background:var(--card-bg)">
                            <thead><tr style="border-bottom:1px solid var(--border-color)">
                                <th style="padding:8px;width:45%">${__("Required Field")}</th>
                                <th style="padding:8px;width:55%">${__("Default Value")}</th>
                            </tr></thead>
                            <tbody>${rows_html}</tbody>
                        </table>
                    </div>
                `);

                // Load Link options from remote client site
                dv_wrap.find("select.ri-dv-input").each((_, sel) => {
                    const $sel = $(sel);
                    const fn = $sel.data("fn");
                    const link_dt = $sel.data("link-dt");
                    frappe.call({
                        method: "mubtkir_ai_creator.api.importer.get_field_options",
                        args: { client_site: this.client_site, doctype: link_dt },
                        callback: (r2) => {
                            const opts = r2.message || [];
                            const cur = this.default_values[fn] || "";
                            const html_opts = [`<option value="">— ${__("Select {0}", [link_dt])} —</option>`].concat(
                                opts.map(v => `<option value="${frappe.utils.escape_html(v)}" ${v === cur ? "selected" : ""}>${frappe.utils.escape_html(v)}</option>`)
                            ).join("");
                            $sel.html(html_opts);
                            refresh_next_state();
                        },
                    });
                });

                dv_wrap.find(".ri-dv-input").on("change input", (e) => {
                    const $el = $(e.currentTarget);
                    const fn = $el.data("fn");
                    this.default_values[fn] = ($el.val() || "").trim();
                    if (this.import_mode === "Multi-Stage Migration" && this.multi_stage_list[this.active_stage_idx]) {
                        this.multi_stage_list[this.active_stage_idx].default_values = this.default_values;
                    }
                    refresh_next_state();
                });

                refresh_next_state();
            },
        });
    }

    save_mapping_dialog() {
        const d = new frappe.ui.Dialog({
            title: __("Save Mapping"),
            fields: [
                { fieldname: "title", fieldtype: "Data", label: __("Mapping Name"), reqd: 1 },
                { fieldname: "is_default", fieldtype: "Check", label: __("Default Mapping") },
                { fieldname: "notes", fieldtype: "Small Text", label: __("Notes") },
            ],
            primary_action_label: __("Save"),
            primary_action: (v) => {
                frappe.call({
                    method: "mubtkir_ai_creator.api.importer.save_mapping",
                    args: { mapping_title: v.title, client_site: this.client_site, doctype: this.remote_doctype, mapping_data: JSON.stringify(this.mapping), is_default: v.is_default?1:0, notes: v.notes||"" },
                    callback: () => { frappe.show_alert({ message: __("Mapping saved"), indicator: "green" }); d.hide(); },
                });
            },
        });
        d.show();
    }

    load_mapping_dialog() {
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.list_mappings",
            args: { client_site: this.client_site, doctype: this.remote_doctype },
            callback: (r) => {
                const mappings = r.message || [];
                if (!mappings.length) { frappe.msgprint(__("No saved mappings for this DocType")); return; }
                const d = new frappe.ui.Dialog({
                    title: __("Load Mapping"),
                    fields: [{ fieldname: "mapping", fieldtype: "Select", label: __("Mapping"), options: mappings.map(m=>m.mapping_title).join("\n"), reqd: 1 }],
                    primary_action_label: __("Load"),
                    primary_action: (v) => {
                        frappe.call({
                            method: "mubtkir_ai_creator.api.importer.load_mapping",
                            args: { mapping_name: v.mapping },
                            callback: (r2) => { this.mapping = r2.message.mapping_data || {}; d.hide(); this.render(); },
                        });
                    },
                });
                d.show();
            },
        });
    }

    // ─── Step 4: Preview ───
    render_preview_step(container) {
        if (!this.file_data) return;
        const mapped = this.file_data.headers.filter(h => this.mapping[h]);
        const th = mapped.map(h => `<th>${frappe.utils.escape_html(this.mapping[h])}</th>`).join("");
        const rows = (this.file_data.rows||[]).slice(0,20).map(row => {
            const cells = mapped.map(h => { const idx = this.file_data.headers.indexOf(h); return `<td>${frappe.utils.escape_html(idx<row.length?row[idx]:"")}</td>`; }).join("");
            return `<tr>${cells}</tr>`;
        }).join("");

        container.html(`
            ${this.import_mode === "Multi-Stage Migration" && this.multi_stage_list.length ? `
                <div class="ri-panel" style="padding:10px 16px;margin-bottom:12px">
                    <span style="font-size:12px;color:var(--text-muted);margin-inline-end:8px">${__("Preview Stage")}:</span>
                    ${this.multi_stage_list.map((s, idx) =>
                        `<button type="button" class="btn btn-xs ${idx === this.active_stage_idx ? "btn-primary" : "btn-default"} ri-preview-stage-tab" data-idx="${idx}" style="margin:2px">${frappe.utils.escape_html(s.stage)}</button>`
                    ).join("")}
                </div>
            ` : ""}
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Data Preview")} <span style="font-weight:normal;color:var(--text-muted);font-size:12px">(${__("{0} rows — showing {1}", [this.file_data.total_rows, Math.min(20,this.file_data.total_rows)])})</span></div>
                <div class="ri-preview-wrapper"><table class="ri-preview-table"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table></div>
            </div>
            <div id="ri-validation-panel"></div>
            <div class="ri-panel" id="ri-ai-matching-panel">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
                    <div class="ri-panel-title" style="margin:0">${__("AI Entity Matching & Manual Resolution")}</div>
                    <div style="display:flex;gap:8px;align-items:center">
                        <select id="ri-match-entity-type" class="form-control input-xs" style="width:140px">
                            <option value="Item">${__("Items")}</option>
                            <option value="Account">${__("Accounts")}</option>
                            <option value="Customer">${__("Customers")}</option>
                            <option value="Supplier">${__("Suppliers")}</option>
                        </select>
                        <button class="btn btn-xs btn-primary" id="ri-btn-run-ai-match">✨ ${__("Match with AI")}</button>
                    </div>
                </div>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">
                    ${__("Match items/accounts whose names or codes changed between the source system and ERPNext, then review or edit them below.")}
                </div>
                <div id="ri-ai-match-table-wrap"></div>
            </div>
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Import Options")}</div>
                <div id="ri-import-options"></div>
            </div>
            <div class="ri-actions">
                <button class="btn btn-default btn-sm" id="ri-btn-prev-4">← ${__("Back")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-start-import" disabled>${__("Start Import")} ⚡</button>
            </div>
        `);
        this.render_import_options(container.find("#ri-import-options"));
        container.find("#ri-btn-prev-4").on("click", () => this.prev_step());
        container.find("#ri-btn-start-import").on("click", () => this.create_and_start_import());
        container.find(".ri-preview-stage-tab").on("click", async (e) => {
            const idx = parseInt($(e.currentTarget).data("idx"), 10);
            await this._activate_multi_stage(idx);
            this.render_preview_step(container);
        });
        container.find("#ri-btn-run-ai-match").on("click", () => this.run_ai_entity_matching(container));

        // Pre-select default entity type based on DocType
        if (["Journal Entry", "Vouchers Entry"].includes(this.remote_doctype)) {
            container.find("#ri-match-entity-type").val("Account");
        } else if (this.remote_doctype === "Customer") {
            container.find("#ri-match-entity-type").val("Customer");
        } else if (this.remote_doctype === "Supplier") {
            container.find("#ri-match-entity-type").val("Supplier");
        }

        // Run pre-import validation
        const vp = container.find("#ri-validation-panel");
        vp.html(`<div class="ri-panel"><div class="text-muted" style="padding:12px">${__("Validating data...")}</div></div>`);
        const file_source = this.file_url === "__google_sheet__" ? this.google_sheet_url : this.file_url;
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.validate_data",
            args: {
                file_url: file_source,
                mapping: JSON.stringify(this.mapping),
                client_site: this.client_site,
                doctype: this.remote_doctype,
                child_file_url: this.child_file_url || "",
                entity_resolutions: JSON.stringify(this.entity_resolutions || {}),
                default_values: JSON.stringify(this.default_values || {}),
            },
            callback: (r) => {
                const v = r.message || {};
                if (v.warnings_count > 0) {
                    const warn_rows = (v.warnings || []).slice(0, 30).map(w => {
                        const msgs = (w.warnings || []).map(m => frappe.utils.escape_html(m)).join("<br>");
                        return `<tr><td style="color:var(--orange-500);font-weight:600;white-space:nowrap;padding:8px 12px">${__("Row {0}", [w.row])}</td><td style="padding:8px 12px">${msgs}</td></tr>`;
                    }).join("");
                    vp.html(`
                        <div class="ri-panel">
                            <div class="ri-panel-title" style="color:var(--orange-600)">⚠ ${__("Validation Warnings ({0} rows)", [v.warnings_count])}</div>
                            <div style="max-height:250px;overflow-y:auto;border:1px solid var(--border-color);border-radius:var(--border-radius)">
                                <table style="width:100%;font-size:13px;border-collapse:collapse">
                                    <thead><tr style="background:var(--bg-light-gray)"><th style="padding:8px 12px;text-align:left">${__("Row")}</th><th style="padding:8px 12px;text-align:left">${__("Warning")}</th></tr></thead>
                                    <tbody>${warn_rows}</tbody>
                                </table>
                            </div>
                            <div style="margin-top:8px;font-size:12px;color:var(--text-muted)">${__("You can still proceed — these are warnings, not blocking errors.")}</div>
                        </div>
                    `);
                } else {
                    vp.html(`<div class="ri-panel"><div class="text-success" style="padding:12px;font-size:14px">✓ ${__("Validation passed — no issues detected")}</div></div>`);
                }
                container.find("#ri-btn-start-import").prop("disabled", false);
            },
            error: () => {
                vp.html(`<div class="ri-panel"><div class="text-muted" style="padding:12px">${__("Validation skipped — could not connect")}</div></div>`);
                container.find("#ri-btn-start-import").prop("disabled", false);
            },
        });
    }

    render_import_options(container) {
        const opts = [
            { key: "submit_after_import", label: __("Submit After Import"), def: false },
            { key: "skip_failed_rows", label: __("Skip Failed Rows"), def: true },
            { key: "send_emails", label: __("Send Emails"), def: false },
            { key: "ignore_empty_values", label: __("Ignore Empty Values"), def: true },
            { key: "ignore_link_validation", label: __("Ignore Link Validation"), def: false },
            { key: "update_child_tables", label: __("Update Child Tables"), def: false },
            { key: "import_attachments", label: __("Import Attachments"), def: false },
            { key: "run_as_background_job", label: __("Run as Background Job"), def: true },
        ];
        this.import_options = {};
        const html = opts.map(o => { this.import_options[o.key] = o.def; return `<label class="ri-option-item"><input type="checkbox" data-key="${o.key}" ${o.def?"checked":""}><span>${o.label}</span></label>`; }).join("");
        container.html(`<div class="ri-options-grid">${html}</div>
            <div style="margin-top:12px"><label style="font-size:13px">${__("Batch Size")}: <input type="number" id="ri-batch-size" value="200" min="10" max="5000" style="width:80px;margin-right:8px" class="input-with-feedback form-control input-xs"></label></div>`);
        container.find("input[type=checkbox]").on("change", e => { this.import_options[$(e.target).data("key")] = e.target.checked; });
    }

    async run_ai_entity_matching(container) {
        const entity_type = container.find("#ri-match-entity-type").val();
        const wrap = container.find("#ri-ai-match-table-wrap");
        wrap.html(`<div class="text-muted" style="padding:10px">${__("Running AI matching against remote {0}...", [entity_type])}</div>`);
        const is_gsheet = this.file_url === "__google_sheet__";
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.match_file_entities",
            args: {
                client_site: this.client_site,
                file_url: is_gsheet ? "" : this.file_url,
                mapping: JSON.stringify(this.mapping),
                target_doctype: entity_type,
                source_system: this.source_system || "Daftra",
                child_file_url: this.child_file_url || "",
                google_sheet_url: is_gsheet ? this.google_sheet_url : "",
                use_ai: 1,
            },
            callback: (r) => {
                const res = r.message || {};
                const matches = res.matches || [];
                const options = res.remote_options || [];
                if (!matches.length) {
                    wrap.html(`<div class="text-muted" style="padding:8px">${__("No {0} values found in mapped columns.", [entity_type])}</div>`);
                    return;
                }
                const rows_html = matches.map((m, idx) => {
                    const opts_html = [`<option value="">— ${__("Select")} —</option>`].concat(
                        options.map(o => `<option value="${frappe.utils.escape_html(o.value)}" ${o.value === m.target ? "selected" : ""}>${frappe.utils.escape_html(o.display)}</option>`)
                    ).join("");
                    const badge_cls = m.confidence >= 85 ? "green" : (m.confidence >= 55 ? "orange" : "red");
                    return `<tr data-idx="${idx}" data-source="${frappe.utils.escape_html(m.source)}">
                        <td style="padding:6px 8px;font-weight:600">${frappe.utils.escape_html(m.source)}</td>
                        <td style="padding:6px 8px"><span class="indicator-pill ${badge_cls}">${m.confidence}% (${frappe.utils.escape_html(m.method)})</span><div style="font-size:11px;color:var(--text-muted)">${frappe.utils.escape_html(m.reason || "")}</div></td>
                        <td style="padding:6px 8px"><select class="form-control input-xs ri-match-target">${opts_html}</select></td>
                        <td style="padding:6px 8px">
                            <select class="form-control input-xs ri-match-action">
                                <option value="map" ${m.action === "map" ? "selected" : ""}>${__("Map")}</option>
                                <option value="skip" ${m.action !== "map" ? "selected" : ""}>${__("Keep Original / Skip")}</option>
                            </select>
                        </td>
                    </tr>`;
                }).join("");

                wrap.html(`
                    <div style="max-height:320px;overflow-y:auto;border:1px solid var(--border-color);border-radius:var(--border-radius)">
                        <table style="width:100%;font-size:12px;border-collapse:collapse">
                            <thead><tr style="background:var(--bg-light-gray)">
                                <th style="padding:8px">${__("Source Value")}</th>
                                <th style="padding:8px">${__("AI Confidence")}</th>
                                <th style="padding:8px">${__("Target in ERPNext (Editable)")}</th>
                                <th style="padding:8px">${__("Action")}</th>
                            </tr></thead>
                            <tbody>${rows_html}</tbody>
                        </table>
                    </div>
                    <div style="margin-top:8px;display:flex;justify-content:flex-end;gap:8px">
                        <button class="btn btn-xs btn-success" id="ri-btn-save-matches">✓ ${__("Save & Apply Mappings")}</button>
                    </div>
                `);

                wrap.find("#ri-btn-save-matches").on("click", () => {
                    const list = [];
                    const map_obj = {};
                    wrap.find("tbody tr").each((_, tr) => {
                        const $tr = $(tr);
                        const source = $tr.data("source");
                        const target = $tr.find(".ri-match-target").val();
                        const action = $tr.find(".ri-match-action").val();
                        list.push({ source, target, action, confidence: 100 });
                        if (action === "map" && target) {
                            map_obj[source] = { action: "map", target };
                        }
                    });
                    this.entity_resolutions[entity_type] = map_obj;
                    frappe.call({
                        method: "mubtkir_ai_creator.api.importer.save_entity_aliases",
                        args: {
                            client_site: this.client_site,
                            source_system: this.source_system || "Daftra",
                            target_doctype: entity_type,
                            resolutions: JSON.stringify(list),
                        },
                        callback: (r2) => {
                            frappe.show_alert({ message: __("Saved & applied {0} mappings", [(r2.message || {}).saved || 0]), indicator: "green" });
                        },
                    });
                });
            },
        });
    }

    async create_and_start_import() {
        const batch_size = parseInt($("#ri-batch-size").val()) || 200;
        if (this.import_mode === "Multi-Stage Migration" && this.multi_stage_list.length) {
            try {
                const opts = Object.assign({ batch_size }, this.import_options || {});
                const resp = await frappe.call({
                    method: "mubtkir_ai_creator.api.importer.start_multi_import",
                    args: {
                        client_site: this.client_site,
                        source_system: this.source_system || "Daftra",
                        import_type: this.import_type || "Insert",
                        stages: JSON.stringify(this.multi_stage_list),
                        options: JSON.stringify(opts),
                        entity_resolutions: JSON.stringify(this.entity_resolutions || {}),
                    },
                });
                this.multi_imports = (resp.message || {}).imports || [];
                this.import_doc = this.multi_imports[0] || null;
                this.next_step();
            } catch (e) {
                frappe.msgprint({ title: __("Error"), message: e.message || __("Failed to start multi-stage import"), indicator: "red" });
            }
            return;
        }
        const is_gsheet = this.file_url === "__google_sheet__";
        const doc_data = {
            doctype: "AI Remote Import",
            client_site: this.client_site,
            source_system: this.source_system || "General / ERPNext",
            remote_doctype: this.remote_doctype,
            import_type: this.import_type || "Insert",
            source_file: is_gsheet ? "" : this.file_url,
            child_source_file: this.child_file_url || "",
            source_file_name: is_gsheet ? this.file_name : (this.file_url ? this.file_url.split("/").pop() : ""),
            google_sheet_url: is_gsheet ? this.google_sheet_url : "",
            column_mapping: JSON.stringify(this.mapping),
            default_values: JSON.stringify(this.default_values || {}),
            entity_resolutions: JSON.stringify(this.entity_resolutions || {}),
            batch_size,
            total_rows: this.file_data.total_rows,
            ...this.import_options,
        };
        try {
            const resp = await frappe.call({ method: "frappe.client.insert", args: { doc: doc_data } });
            this.import_doc = resp.message;
            await frappe.call({ method: "mubtkir_ai_creator.api.importer.start_import", args: { import_name: this.import_doc.name } });
            this.next_step();
        } catch (e) {
            frappe.msgprint({ title: __("Error"), message: e.message || __("Failed to start import"), indicator: "red" });
        }
    }

    // ─── Step 5: Progress ───
    render_import_step(container) {
        if (this.import_mode === "Multi-Stage Migration" && this.multi_imports.length) {
            const list_html = this.multi_imports.map(m =>
                `<tr>
                    <td style="padding:8px;font-weight:600">${frappe.utils.escape_html(m.stage)}</td>
                    <td style="padding:8px"><a href="/app/ai-remote-import/${encodeURIComponent(m.name)}" target="_blank">${frappe.utils.escape_html(m.name)}</a></td>
                    <td style="padding:8px" class="ri-ms-status" data-name="${frappe.utils.escape_html(m.name)}"><span class="text-muted">${__("Queued")}</span></td>
                </tr>`
            ).join("");
            container.html(`
                <div class="ri-panel">
                    <div class="ri-panel-title">${__("Multi-Stage Import Progress")}</div>
                    <table style="width:100%;font-size:13px;border-collapse:collapse">
                        <thead><tr style="background:var(--bg-light-gray)"><th style="padding:8px">${__("Stage")}</th><th style="padding:8px">${__("Import Job")}</th><th style="padding:8px">${__("Status")}</th></tr></thead>
                        <tbody>${list_html}</tbody>
                    </table>
                </div>
                <div class="ri-actions">
                    <button class="btn btn-default btn-sm" id="ri-btn-new-import">${__("New Import")}</button>
                </div>
            `);
            container.find("#ri-btn-new-import").on("click", () => { this.current_step = 0; this.multi_imports = []; this.render(); });
            const poll = setInterval(async () => {
                let all_done = true;
                for (const m of this.multi_imports) {
                    const r = await frappe.call({ method: "mubtkir_ai_creator.api.importer.get_import_status", args: { import_name: m.name } });
                    const st = r.message || {};
                    const cell = container.find(`.ri-ms-status[data-name="${m.name}"]`);
                    cell.html(`<strong>${frappe.utils.escape_html(st.status || "Pending")}</strong> (${st.imported_rows || 0}/${st.total_rows || 0})`);
                    if (!["Success", "Partial Success", "Failed", "Cancelled"].includes(st.status)) {
                        all_done = false;
                    }
                }
                if (all_done) clearInterval(poll);
            }, 3000);
            return;
        }
        container.html(`
            <div class="ri-panel">
                <div class="ri-panel-title">${__("Import Progress")} — ${this.import_doc?.name||""}</div>
                <div class="ri-progress-container">
                    <div class="ri-progress-bar-wrapper">
                        <div class="ri-progress-bar" id="ri-pbar" style="width:0%"></div>
                        <div class="ri-progress-text" id="ri-ptext">0%</div>
                    </div>
                </div>
                <div class="ri-progress-stats">
                    <div class="ri-stat success"><div class="ri-stat-value" id="ri-stat-imported">0</div><div class="ri-stat-label">${__("Imported")}</div></div>
                    <div class="ri-stat error"><div class="ri-stat-value" id="ri-stat-failed">0</div><div class="ri-stat-label">${__("Failed")}</div></div>
                    <div class="ri-stat warning"><div class="ri-stat-value" id="ri-stat-skipped">0</div><div class="ri-stat-label">${__("Skipped")}</div></div>
                    <div class="ri-stat"><div class="ri-stat-value" id="ri-stat-total">${this.file_data?.total_rows||0}</div><div class="ri-stat-label">${__("Total")}</div></div>
                    <div class="ri-stat"><div class="ri-stat-value" id="ri-stat-batch">0/0</div><div class="ri-stat-label">${__("Batch")}</div></div>
                </div>
                <div id="ri-import-status" style="margin-top:16px;text-align:center"></div>
            </div>
            <div id="ri-error-panel"></div>
            <div class="ri-actions">
                <button class="btn btn-danger btn-sm" id="ri-btn-cancel-import">${__("Cancel")}</button>
                <button class="btn btn-default btn-sm" id="ri-btn-new-import" style="display:none">${__("New Import")}</button>
                <button class="btn btn-success btn-sm" id="ri-btn-reimport-gsheet" style="display:none">🔄 ${__("Re-import from Sheet")}</button>
                <button class="btn btn-warning btn-sm" id="ri-btn-retry" style="display:none">${__("Retry Failed")}</button>
                <button class="btn btn-primary btn-sm" id="ri-btn-resume" style="display:none">${__("Resume")}</button>
            </div>
        `);
        container.find("#ri-btn-cancel-import").on("click", () => this.cancel_import());
        container.find("#ri-btn-new-import").on("click", () => { this.current_step=0; this.import_doc=null; this.meta=null; this.file_data=null; this.file_url=null; this.file_name=null; this.mapping={}; this.render(); });
        container.find("#ri-btn-retry").on("click", () => this.retry_import());
        container.find("#ri-btn-resume").on("click", () => this.resume_import());
        container.find("#ri-btn-reimport-gsheet").on("click", () => this.reimport_from_gsheet());
        this.start_progress_polling();
    }

    start_progress_polling() {
        if (!this.import_doc) return;
        frappe.realtime.on("import_progress", d => { if (d.import_name===this.import_doc.name) this.update_progress_ui(d); });
        frappe.realtime.on("import_complete", d => { if (d.import_name===this.import_doc.name) this.on_import_complete(d); });
        this._poll_timer = setInterval(() => {
            frappe.call({
                method: "mubtkir_ai_creator.api.importer.get_import_status",
                args: { import_name: this.import_doc.name },
                callback: (r) => {
                    const d = r.message;
                    this.update_progress_ui(d);
                    if (["Success","Failed","Partial Success","Cancelled"].includes(d.status)) this.on_import_complete(d);
                },
            });
        }, 3000);
    }

    update_progress_ui(d) {
        const pct = d.progress_percent || 0;
        $("#ri-pbar").css("width", pct+"%");
        $("#ri-ptext").text(Math.round(pct)+"%");
        $("#ri-stat-imported").text(d.imported_rows ?? d.imported ?? 0);
        $("#ri-stat-failed").text(d.failed_rows ?? d.failed ?? 0);
        $("#ri-stat-skipped").text(d.skipped_rows ?? d.skipped ?? 0);
        if (d.total_rows) $("#ri-stat-total").text(d.total_rows);
        if (d.current_batch !== undefined) $("#ri-stat-batch").text(`${d.current_batch}/${d.total_batches||"?"}`);
    }

    on_import_complete(d) {
        if (this._poll_timer) { clearInterval(this._poll_timer); this._poll_timer=null; }
        const status = d.status;
        let icon="✓", color="green";
        if (status==="Failed") { icon="✗"; color="red"; }
        else if (status==="Partial Success") { icon="⚠"; color="orange"; }
        else if (status==="Cancelled") { icon="⊘"; color="grey"; }

        // Final fetch to get accurate numbers
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.get_import_status",
            args: { import_name: this.import_doc.name },
            callback: (r) => { if (r.message) this.update_progress_ui(r.message); },
        });

        $("#ri-import-status").html(`<div style="font-size:18px;font-weight:700;color:var(--${color}-600)">${icon} ${__(status)}</div>`);
        $("#ri-btn-cancel-import").hide();
        $("#ri-btn-new-import").show();
        // Show Re-import button if source was Google Sheet
        if (this.import_doc && this.import_doc.google_sheet_url) {
            $("#ri-btn-reimport-gsheet").show();
        }
        if (status==="Failed"||status==="Partial Success") { $("#ri-btn-retry").show(); if (d.is_resumable) $("#ri-btn-resume").show(); this.load_errors(); }
    }

    load_errors() {
        frappe.call({
            method: "frappe.client.get",
            args: { doctype: "AI Remote Import", name: this.import_doc.name },
            callback: (r) => {
                const error_log = r.message.error_log;
                if (!error_log) return;
                try {
                    const errors = JSON.parse(error_log);
                    if (!errors.length) return;
                    // Format errors as a readable table
                    const rows = errors.slice(0,50).map(e => {
                        const msg = this._extract_error_message(e.error);
                        return `<tr>
                            <td style="color:var(--red-500);font-weight:600;white-space:nowrap;padding:8px 12px">${__("Row {0}", [e.row])}</td>
                            <td style="padding:8px 12px">${frappe.utils.escape_html(msg)}</td>
                        </tr>`;
                    }).join("");
                    $("#ri-error-panel").html(`
                        <div class="ri-panel">
                            <div class="ri-panel-title">${__("Errors ({0})", [errors.length])}</div>
                            <div style="max-height:350px;overflow-y:auto;border:1px solid var(--border-color);border-radius:var(--border-radius)">
                                <table style="width:100%;font-size:13px;border-collapse:collapse">
                                    <thead><tr style="background:var(--bg-light-gray)">
                                        <th style="padding:8px 12px;text-align:left">${__("Row")}</th>
                                        <th style="padding:8px 12px;text-align:left">${__("Error")}</th>
                                    </tr></thead>
                                    <tbody>${rows}</tbody>
                                </table>
                            </div>
                        </div>
                    `);
                } catch (ex) { /* ignore */ }
            },
        });
    }

    _extract_error_message(raw) {
        // Extract readable error from raw API error string
        if (!raw) return "Unknown error";
        try {
            // Try to find exception message in JSON
            const jsonMatch = raw.match(/\{"exception":\s*"([^"]+)"/);
            if (jsonMatch) {
                let msg = jsonMatch[1];
                // Clean up the exception prefix
                msg = msg.replace(/^frappe\.exceptions\.\w+:\s*/, "");
                return msg;
            }
            // Try _server_messages
            const smMatch = raw.match(/"message":\s*"([^"]+)"/);
            if (smMatch) return smMatch[1];
            // Try to decode unicode escapes
            if (raw.includes("\\u0")) {
                try { return JSON.parse('"' + raw.replace(/"/g, '\\"') + '"'); } catch(e) {}
            }
        } catch (e) { /* fall through */ }
        // Fallback: clean up common noise
        return raw.replace(/https?:\/\/[^\s]+/g, "").replace(/\\n/g, " ").replace(/\\"/g, '"').substring(0, 300);
    }

    cancel_import() {
        frappe.confirm(__("Cancel this import?"), () => {
            frappe.call({ method: "mubtkir_ai_creator.api.importer.cancel_import", args: { import_name: this.import_doc.name }, callback: () => this.on_import_complete({ status: "Cancelled" }) });
        });
    }

    resume_import() {
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.resume_import",
            args: { import_name: this.import_doc.name },
            callback: () => { frappe.show_alert({ message: __("Import resumed"), indicator: "blue" }); this.render_import_step(this.wrapper.find(".ri-step-content")); },
        });
    }

    reimport_from_gsheet() {
        frappe.confirm(__("Re-import latest data from the same Google Sheet with the same mapping?"), () => {
            // Reuse saved mapping and settings from the previous import
            const prev = this.import_doc;
            frappe.call({
                method: "frappe.client.get",
                args: { doctype: "AI Remote Import", name: prev.name },
                freeze: true,
                freeze_message: __("Loading previous import settings..."),
                callback: (r) => {
                    const doc = r.message;
                    const gsheet_url = doc.google_sheet_url;
                    if (!gsheet_url) {
                        frappe.msgprint(__("No Google Sheet URL found on this import."));
                        return;
                    }
                    // Set state from previous import
                    this.client_site = doc.client_site;
                    this.remote_doctype = doc.remote_doctype;
                    this.google_sheet_url = gsheet_url;
                    this.file_url = "__google_sheet__";
                    this.import_type = doc.import_type || "Insert";
                    try { this.mapping = JSON.parse(doc.column_mapping || "{}"); } catch(e) { this.mapping = {}; }

                    // Fetch fresh data from Google Sheet
                    frappe.call({
                        method: "mubtkir_ai_creator.api.importer.preview_google_sheet",
                        args: { url: gsheet_url, limit: 5 },
                        freeze: true,
                        freeze_message: __("Reading latest data from Google Sheet..."),
                        callback: (pr) => {
                            const sheet_data = pr.message;
                            this.file_data = sheet_data;
                            this.file_name = sheet_data.file_name;

                            // Load meta then go straight to preview step
                            frappe.call({
                                method: "mubtkir_ai_creator.api.importer.get_doctype_meta",
                                args: { client_site: this.client_site, doctype: this.remote_doctype },
                                callback: (mr) => {
                                    this.meta = mr.message;
                                    this.import_doc = null;
                                    this.current_step = 3; // Preview step
                                    this.render();
                                    frappe.show_alert({ message: __("Loaded {0} rows — review and start import", [sheet_data.total_rows]), indicator: "blue" }, 5);
                                },
                            });
                        },
                        error: () => { frappe.msgprint(__("Failed to read Google Sheet — make sure it's still accessible.")); },
                    });
                },
            });
        });
    }

    retry_import() {
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.retry_failed_rows",
            args: { import_name: this.import_doc.name },
            callback: (r) => {
                if (r.message?.retry_import) {
                    this.import_doc = { name: r.message.retry_import };
                    frappe.show_alert({ message: __("Retry import created"), indicator: "blue" });
                    this.render_import_step(this.wrapper.find(".ri-step-content"));
                }
            },
        });
    }

    // ─── Dashboard ───
    show_dashboard() {
        frappe.call({
            method: "mubtkir_ai_creator.api.importer.get_dashboard",
            callback: (r) => {
                const d = r.message;
                this.wrapper.html("");
                const top_dt = (d.top_doctypes||[]).map(x => `<tr><td>${x.remote_doctype}</td><td>${x.cnt}</td><td>${x.total_imported}</td></tr>`).join("");
                const top_cl = (d.top_clients||[]).map(x => `<tr><td>${x.client_site}</td><td>${x.cnt}</td><td>${x.total_imported}</td></tr>`).join("");
                this.wrapper.html(`
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
                        <h3>${__("Remote Import Dashboard")}</h3>
                        <button class="btn btn-primary btn-sm" id="ri-btn-back-wizard">← ${__("New Import")}</button>
                    </div>
                    <div class="ri-dashboard-grid">
                        <div class="ri-dashboard-card"><div class="value">${d.total_imports}</div><div class="label">${__("Total Imports")}</div></div>
                        <div class="ri-dashboard-card"><div class="value" style="color:var(--green-600)">${d.successful}</div><div class="label">${__("Successful")}</div></div>
                        <div class="ri-dashboard-card"><div class="value" style="color:var(--red-600)">${d.failed}</div><div class="label">${__("Failed")}</div></div>
                        <div class="ri-dashboard-card"><div class="value">${d.avg_speed}</div><div class="label">${__("Avg Speed (rows/sec)")}</div></div>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
                        <div class="ri-panel"><div class="ri-panel-title">${__("Top DocTypes")}</div><table class="ri-preview-table" style="white-space:normal"><thead><tr><th>${__("DocType")}</th><th>${__("Count")}</th><th>${__("Rows")}</th></tr></thead><tbody>${top_dt||`<tr><td colspan="3" class="text-muted">${__("No data")}</td></tr>`}</tbody></table></div>
                        <div class="ri-panel"><div class="ri-panel-title">${__("Top Clients")}</div><table class="ri-preview-table" style="white-space:normal"><thead><tr><th>${__("Client")}</th><th>${__("Count")}</th><th>${__("Rows")}</th></tr></thead><tbody>${top_cl||`<tr><td colspan="3" class="text-muted">${__("No data")}</td></tr>`}</tbody></table></div>
                    </div>
                `);
                this.wrapper.find("#ri-btn-back-wizard").on("click", () => { this.current_step=0; this.meta=null; this.file_data=null; this.file_url=null; this.file_name=null; this.mapping={}; this.import_doc=null; this.render(); });
            },
        });
    }
}
