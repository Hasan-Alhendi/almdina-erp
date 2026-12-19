(() => {
    "use strict";
    const DB = "almdina_erp_dco_order_cache";
    const VERSION = 5;
    const META = "official_order_metadata";
    const PAYLOADS = "official_order_payloads";
    const FILES = "official_dxf_files";
    const CONTEXT = "__offline_access_context__";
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
        const contexts = metadata.filter((row) => row.offline_context && row.name === CONTEXT && row.origin === location.origin && Date.parse(row.expires_at || "") > Date.now());
        const context = contexts.sort((a, b) => Date.parse(b.verified_online_at || "") - Date.parse(a.verified_online_at || ""))[0];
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
    function valueTable(values) { if (!Array.isArray(values) || !values.length) return `<p class="dco-offline-muted">لا توجد بيانات محلية.</p>`; const keys = [...new Set(values.flatMap((v) => Object.keys(v || {})))].filter((k) => !/cost|price|secret|token|password/i.test(k)).slice(0, 12); return `<table><thead><tr>${keys.map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead><tbody>${values.map((v) => `<tr>${keys.map((k) => `<td>${esc(typeof v[k] === "object" ? JSON.stringify(v[k]) : v[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>`; }
    function renderDetail(name) { const item = state.orders.find((candidate) => rowFor(candidate).name === name); if (!item) return renderList(); const row = rowFor(item); const resources = item.payload.resources || {}; const costs = item.payload.completeness?.costs !== "not_permitted" && resources.costs; const files = state.files.filter((file) => file.order_name === name); root.innerHTML = `<div class="dco-offline-detail">${shellHeader()}<button class="dco-offline-back" id="dco-back">العودة إلى القائمة</button><h1>${esc(row.name)}</h1><section>${summary(row)}</section><section><h2>القياسات</h2>${valueTable(item.payload.document.pieces)}</section><section><h2>خطة القص</h2><pre>${esc(JSON.stringify(resources.plan_workspace || {}, null, 2))}</pre></section>${costs ? `<section><h2>التكلفة المصرح بها</h2><pre>${esc(JSON.stringify(costs, null, 2))}</pre></section>` : ""}<section><h2>ملفات DXF المتاحة محلياً</h2>${files.map((file, i) => `<button class="dco-offline-back" data-file="${i}">${esc(file.filename || "DXF")}</button>`).join(" ") || `<p class="dco-offline-muted">لا توجد ملفات DXF مؤهلة محلياً.</p>`}</section></div>`; root.querySelector("#dco-back").addEventListener("click", () => { location.hash = ""; renderList(); }); root.querySelectorAll("[data-file]").forEach((button) => button.addEventListener("click", () => { const file = files[Number(button.dataset.file)]; const blob = new Blob([file.content], { type: "application/dxf" }); const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = file.filename || "cutting-plan.dxf"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); })); }
    readState().then((value) => { state = value; const match = location.hash.match(/^#order=(.+)$/); if (match) renderDetail(decodeURIComponent(match[1])); else renderList(); }).catch((error) => { root.innerHTML = `<div class="dco-offline-error">لا توجد نسخة محلية صالحة أو انتهت صلاحية الوصول المحلي. اتصل بالإنترنت وافتح قائمة طلبات القص مرة واحدة لإعدادها. <span class="dco-offline-muted">(${esc(error.message)})</span></div>`; });
})();
