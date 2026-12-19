(() => {
    "use strict";
    const DB = "almdina_erp_dco_order_cache";
    const VERSION = 5;
    const META = "official_order_metadata";
    const PAYLOADS = "official_order_payloads";
    const FILES = "official_dxf_files";
    const CONTEXT = "__offline_access_context__";
    const ACTIVE_CONTEXT = "__offline_active_context__";
    const PROJECTION = 5;
    const root = document.getElementById("dco-offline-root");
    const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;", "'":"&#039;"}[c]));
    const text = (value) => String(value ?? "").trim() || "—";
    const fmtDate = (value) => { try { return value ? new Date(String(value).replace(" ", "T") + (String(value).includes("Z") ? "" : "Z")).toLocaleString() : "—"; } catch (_) { return text(value); } };
    const request = (value) => new Promise((resolve, reject) => { value.onsuccess = () => resolve(value.result); value.onerror = () => reject(value.error || new Error("IndexedDB read failed")); });
    const txRead = (db, stores, operation) => new Promise((resolve, reject) => { const tx = db.transaction(stores, "readonly"); const values = operation(tx); tx.oncomplete = () => resolve(values); tx.onerror = () => reject(tx.error); });
    const open = () => new Promise((resolve, reject) => { const req = indexedDB.open(DB, VERSION); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    async function readState() {
        const db = await open();
        const values = await txRead(db, [META, PAYLOADS, FILES], (tx) => Promise.all([
            request(tx.objectStore(META).getAll()), request(tx.objectStore(PAYLOADS).getAll()), request(tx.objectStore(FILES).getAll()),
        ]));
        const [metadata, payloads, files] = await values;
        const active = metadata.find((row) => row.offline_active_context && row.name === ACTIVE_CONTEXT && row.origin === location.origin && Date.parse(row.expires_at || "") > Date.now());
        const context = metadata.find((row) => row.offline_context && row.name === CONTEXT && row.origin === location.origin && row.scope_key === active?.scope_key && row.access_token === active?.access_token && Date.parse(row.expires_at || "") > Date.now());
        if (!context || Number(context.projection_version) !== PROJECTION) throw new Error("offline_access_unavailable");
        const payloadByKey = new Map(payloads.map((row) => [row.cache_key, row.payload]));
        const orders = metadata.filter((row) => row.scope_key === context.scope_key && row.payload_present && !row.permission_invalidated && Number(row.projection_version) === PROJECTION && !row.offline_context)
            .map((row) => ({ metadata: row, payload: payloadByKey.get(row.cache_key) })).filter((row) => row.payload);
        return { context, orders, files: files.filter((row) => row.scope_key === context.scope_key) };
    }
    function field(document, keys) { for (const key of keys) if (document && document[key] !== undefined && document[key] !== null && String(document[key]).trim()) return document[key]; return ""; }
    function rowFor(item) { const d = item.payload.document || item.payload; return { item, d, name: text(d.name || item.metadata.name), customer: text(field(d, ["customer", "customer_name"])), date: text(field(d, ["order_date", "transaction_date"])), status: text(d.status), board: text(field(d, ["board_description", "board_item"])), edge: text(field(d, ["edge_color", "default_edge_type"])), stage: text(field(d, ["current_production_stage", "current_department"])), assignee: text(d.current_assignee), price: text(d.price_approval_status) }; }
    const summary = (row) => `<dl><dt>العميل</dt><dd>${esc(row.customer)}</dd><dt>التاريخ</dt><dd>${esc(row.date)}</dd><dt>الحالة</dt><dd>${esc(row.status)}</dd><dt>اللوح</dt><dd>${esc(row.board)}</dd><dt>القشاط</dt><dd>${esc(row.edge)}</dd><dt>المرحلة</dt><dd>${esc(row.stage)}</dd>${row.price !== "—" ? `<dt>اعتماد السعر</dt><dd>${esc(row.price)}</dd>` : ""}</dl>`;
    let state = null; let page = 1; const pageSize = 20;
    function shellHeader() { return `<div class="dco-offline-banner">أنت تشاهد نسخة محلية مصرحاً بها من طلبات القص. هذه ليست العدد الإجمالي على الخادم.</div><div class="dco-offline-meta">${state.orders.length} طلباً متاحاً محلياً · آخر مزامنة ناجحة: ${esc(fmtDate(state.context.last_successful_sync_at || state.context.verified_online_at))}</div>`; }
    function renderList() {
        const query = String(document.getElementById("dco-query")?.value || "").toLowerCase().trim(); const status = document.getElementById("dco-status")?.value || "";
        const rows = state.orders.map(rowFor).filter((row) => (!query || [row.name,row.customer,row.board,row.edge,row.stage].join(" ").toLowerCase().includes(query)) && (!status || row.status === status)).sort((a,b) => String(b.date).localeCompare(String(a.date)));
        const pages = Math.max(1, Math.ceil(rows.length / pageSize)); page = Math.min(page, pages); const shown = rows.slice((page - 1) * pageSize, page * pageSize);
        root.innerHTML = `${shellHeader()}<h1>طلبات القص</h1><div class="dco-offline-toolbar"><input id="dco-query" placeholder="رقم الطلب أو اسم العميل" value="${esc(query)}"><select id="dco-status"><option value="">كل الحالات</option>${[...new Set(state.orders.map(rowFor).map((r) => r.status).filter((v) => v !== "—"))].map((v) => `<option ${v === status ? "selected" : ""}>${esc(v)}</option>`).join("")}</select><button class="dco-offline-back" id="dco-refresh">تحديث العرض</button></div><div class="dco-offline-orders">${shown.map((row) => `<article class="dco-offline-card"><h2>${esc(row.name)}</h2>${summary(row)}<button data-open="${esc(row.name)}">فتح الطلب</button></article>`).join("") || `<p class="dco-offline-muted">لا توجد طلبات محلية مطابقة.</p>`}</div><div class="dco-offline-pagination"><button id="dco-prev">السابق</button><span>${page} / ${pages}</span><button id="dco-next">التالي</button></div>`;
        root.querySelector("#dco-query").addEventListener("input", () => { page = 1; renderList(); }); root.querySelector("#dco-status").addEventListener("change", () => { page = 1; renderList(); }); root.querySelector("#dco-refresh").addEventListener("click", renderList); root.querySelector("#dco-prev").addEventListener("click", () => { page = Math.max(1, page - 1); renderList(); }); root.querySelector("#dco-next").addEventListener("click", () => { page = Math.min(pages, page + 1); renderList(); }); root.querySelectorAll("[data-open]").forEach((button) => button.addEventListener("click", () => { location.hash = `order=${encodeURIComponent(button.dataset.open)}`; renderDetail(button.dataset.open); }));
    }
    const LABELS = Object.freeze({ piece_no: "رقم الدرف", name: "المعرف", width_cm: "العرض (سم)", height_cm: "الارتفاع (سم)", length_cm: "الطول (سم)", quantity: "الكمية", piece_type: "النوع", shape: "الشكل", board_description: "وصف اللوح", required_boards: "عدد الألواح", waste_percent: "نسبة الهدر", used_area_m2: "المساحة المستخدمة", total_source_area_m2: "مساحة القطع", estimated_cut_count: "عدد القطوع", estimated_cut_length_m: "طول القطع" });
    const label = (key) => LABELS[key] || String(key || "").replaceAll("_", " ");
    const number = (value, digits = 2) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed.toLocaleString("en-US", { maximumFractionDigits: digits }) : "—"; };
    const money = (value) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"; };
    function safeSnapshot(row) {
        const source = row && (row.snapshot_json || row.plan_json || row.snapshot);
        if (typeof source === "object" && source) return source;
        if (typeof source !== "string" || !source.trim()) return null;
        try { return JSON.parse(source); } catch (_) { return null; }
    }
    function metricCards(totals, quality) {
        const values = [["required_boards", totals.required_boards], ["waste_percent", totals.waste_percent == null ? null : `${number(totals.waste_percent)}%`], ["used_area_m2", totals.used_area_m2], ["estimated_cut_count", quality.estimated_cut_count]];
        return `<div class="dco-offline-metrics">${values.filter(([, value]) => value !== null && value !== undefined && value !== "").map(([key, value]) => `<div class="dco-offline-metric"><span>${esc(label(key))}</span><strong>${esc(typeof value === "string" ? value : number(value))}</strong></div>`).join("")}</div>`;
    }
    function planBoard(sheet, index) {
        const width = Number(sheet.width_mm || sheet.board_width_mm || sheet.length_mm || 0);
        const height = Number(sheet.height_mm || sheet.board_height_mm || sheet.width_mm || 0);
        const pieces = Array.isArray(sheet.pieces) ? sheet.pieces : [];
        const boardPieces = pieces.map((piece, pieceIndex) => {
            const x = Number(piece.x_mm ?? piece.x ?? 0); const y = Number(piece.y_mm ?? piece.y ?? 0);
            const w = Number(piece.width_mm ?? piece.width ?? 0); const h = Number(piece.height_mm ?? piece.height ?? 0);
            const left = width > 0 ? Math.max(0, Math.min(96, x / width * 100)) : 0;
            const top = height > 0 ? Math.max(0, Math.min(96, y / height * 100)) : 0;
            const pw = width > 0 ? Math.max(2, Math.min(100 - left, w / width * 100)) : 20;
            const ph = height > 0 ? Math.max(2, Math.min(100 - top, h / height * 100)) : 12;
            return `<span class="dco-offline-piece" style="left:${left}%;top:${top}%;width:${pw}%;height:${ph}%" title="${esc(piece.piece_no || piece.name || `#${pieceIndex + 1}`)}">${esc(piece.piece_no || piece.name || pieceIndex + 1)}</span>`;
        }).join("");
        return `<div class="dco-offline-sheet"><div class="dco-offline-sheet-title">لوح ${index + 1} · ${esc(number(width, 0))} × ${esc(number(height, 0))} مم</div><div class="dco-offline-board">${boardPieces || `<span class="dco-offline-muted">لا توجد معاينة هندسية محفوظة</span>`}</div></div>`;
    }
    function planCard(source, row) {
        if (!row) return "";
        const plan = safeSnapshot(row); const summary = plan?.summary || {}; const totals = summary.totals || plan?.totals || row.totals || {}; const quality = summary.quality || plan?.quality || row.quality || {};
        return `<article class="dco-offline-plan-card"><div class="dco-offline-plan-heading"><h3>${esc(source)}</h3><span>${esc(row.status || "")}</span></div>${metricCards(totals, quality)}<div class="dco-offline-sheets">${(plan?.sheets || []).map(planBoard).join("") || `<p class="dco-offline-muted">خطة القص محفوظة دون معاينة ألواح قابلة للرسم.</p>`}</div></article>`;
    }
    function renderPlan(workspace) {
        const plans = workspace?.plans || workspace || {};
        const cards = [["الخطة المعتمدة", plans.approved], ["خطة النظام", plans.system_draft], ["الخطة المرفوعة", plans.uploaded_draft], ["خطة محرر الألواح", plans.board_editor_draft]].map(([source, row]) => planCard(source, row)).join("");
        return `<section><h2>خطة القص</h2>${cards || `<p class="dco-offline-muted">لا توجد خطة قص محفوظة محلياً.</p>`}</section>`;
    }
    function renderPieces(pieces) {
        if (!Array.isArray(pieces) || !pieces.length) return `<p class="dco-offline-muted">لا توجد درف محفوظة محلياً.</p>`;
        const fields = ["piece_no", "width_cm", "height_cm", "quantity", "piece_type", "shape"];
        return `<table><thead><tr>${fields.map((key) => `<th>${esc(label(key))}</th>`).join("")}<th>الإضافات</th></tr></thead><tbody>${pieces.map((piece) => { const addons = Object.entries(piece || {}).filter(([key, value]) => /extra|addon|liner|groove|handle/i.test(key) && value && !/cost|price/i.test(key)).map(([key, value]) => label(key) + ": " + value).join("، "); return `<tr>${fields.map((key) => `<td>${esc(piece?.[key] ?? "—")}</td>`).join("")}<td>${esc(addons || "—")}</td></tr>`; }).join("")}</tbody></table>`;
    }
    function renderCost(costs) {
        if (!costs) return "";
        const order = costs.order || {}; const total = costs.invoice_preview_total_usd ?? order.customer_quote_total_usd ?? order.total_cost_usd;
        const totals = [["تكلفة اللوح", order.mdf_cost_usd], ["تكلفة القص", order.cutting_cost_usd], ["تكلفة القشاط", order.edge_cost_usd], ["التكلفة التشغيلية", order.total_cost_usd], ["الإجمالي", total]];
        const lines = Array.isArray(costs.invoice_preview_lines) ? costs.invoice_preview_lines : [];
        return `<section><h2>التكلفة</h2><div class="dco-offline-cost-cards">${totals.filter(([, value]) => value !== undefined && value !== null).map(([name, value]) => `<div class="dco-offline-cost-card"><span>${esc(name)}</span><strong>${esc(money(value))}</strong><small>USD</small></div>`).join("")}</div>${lines.length ? `<table><thead><tr><th>البند</th><th>الكمية</th><th>المبلغ</th></tr></thead><tbody>${lines.map((line) => `<tr><td>${esc(line.description || line.label || line.item || "—")}</td><td>${esc(line.quantity ?? "—")}</td><td>${esc(money(line.amount_usd ?? line.amount ?? line.total_usd))}</td></tr>`).join("")}</tbody></table>` : ""}</section>`;
    }
    function renderDetail(name) {
        const item = state.orders.find((candidate) => rowFor(candidate).name === name); if (!item) return renderList();
        const row = rowFor(item); const resources = item.payload.resources || {}; const costs = item.payload.completeness?.costs !== "not_permitted" ? resources.costs : null; const files = state.files.filter((file) => file.order_name === name);
        root.innerHTML = `<div class="dco-offline-detail">${shellHeader()}<button class="dco-offline-back" id="dco-back">العودة إلى القائمة</button><h1>${esc(row.name)}</h1><section>${summary(row)}</section><section><h2>القياسات والإضافات</h2>${renderPieces(item.payload.document.pieces)}</section>${renderPlan(resources.plan_workspace)}${renderCost(costs)}<section><h2>ملفات DXF المتاحة محلياً</h2>${files.map((file, i) => `<button class="dco-offline-back" data-file="${i}">${esc(file.filename || "DXF")}</button>`).join(" ") || `<p class="dco-offline-muted">ملف خطة القص غير متوفر محلياً. يرجى الاتصال بالإنترنت لتنزيل الملف.</p>`}</section></div>`;
        root.querySelector("#dco-back").addEventListener("click", () => { location.hash = ""; renderList(); }); root.querySelectorAll("[data-file]").forEach((button) => button.addEventListener("click", () => { const file = files[Number(button.dataset.file)]; const blob = new Blob([file.content], { type: "application/dxf" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = file.filename || "cutting-plan.dxf"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }));
    }
    readState().then((value) => { state = value; const hash = location.hash.match(/^#order=(.+)$/); const pathOrder = window.AlmdinaDcoOfflineRoute?.orderNameFromPath(location.pathname) || ""; const name = hash ? decodeURIComponent(hash[1]) : pathOrder; if (name) renderDetail(name); else renderList(); }).catch((error) => { root.innerHTML = `<div class="dco-offline-error">لا توجد نسخة محلية صالحة أو انتهت صلاحية الوصول المحلي. اتصل بالإنترنت وافتح قائمة طلبات القص مرة واحدة لإعدادها. <span class="dco-offline-muted">(${esc(error.message)})</span></div>`; });
})();
