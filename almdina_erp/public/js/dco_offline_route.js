(() => {
    "use strict";
    const PREFIX = "/desk/almdina-erp/door-cutting-order";
    const PREFIX_PATTERN = /^\/desk\/almdina-erp\/door-cutting-order(?:\/(.*))?$/i;
    const BOARD_EDITOR_PATTERN = /^\/(?:app|desk(?:\/almdina-erp)?)\/board-editor\/([^/]+)\/([^/]+)(?:\/([^/]+))?$/i;
    const CNC_SHEET_PATTERN = /^\/(?:app|desk(?:\/almdina-erp)?)\/cnc-sheet-settings\/([^/]+)\/([^/]+)$/i;
    const CNC_ORDER_PATTERN = /^\/(?:app|desk(?:\/almdina-erp)?)\/cnc-order-settings\/([^/]+)$/i;
    const OFFLINE_PAGES = Object.freeze(["board-editor", "cnc-sheet-settings", "cnc-order-settings"]);

    const normalizePath = (pathname) => {
        const raw = String(pathname || "").split("?")[0].split("#")[0];
        return raw.replace(/\/+$/, "") || "/";
    };

    const decodeSegment = (value) => {
        try { return decodeURIComponent(String(value || "")); }
        catch (_) { return ""; }
    };

    const scopedCacheKey = (kind, site, user, extra) => {
        const parts = [
            `/__almdina_dco_${kind}__`,
            encodeURIComponent(String(site || "").trim()),
            encodeURIComponent(String(user || "").trim()),
        ];
        if (extra) parts.push(encodeURIComponent(String(extra).trim()));
        return parts.join("/");
    };

    const route = (pathname) => {
        const value = normalizePath(pathname);
        const match = value.match(PREFIX_PATTERN);
        if (!match) return null;
        const rest = String(match[1] || "");
        if (!rest) return { list: true, orderName: "", view: "list" };
        const parts = rest.split("/").filter(Boolean);
        if (!parts.length) return { list: true, orderName: "", view: "list" };
        if (parts[0].toLowerCase() === "view") {
            if (!parts[1]) return null;
            return { list: true, orderName: "", view: parts[1].toLowerCase() };
        }
        if (parts.length !== 1) return null;
        const orderName = decodeSegment(parts[0]).trim();
        if (!orderName || orderName.toLowerCase() === "view") return null;
        return { list: false, orderName, view: "" };
    };

    const boardEditorRoute = (pathname) => {
        const value = normalizePath(pathname);
        const match = value.match(BOARD_EDITOR_PATTERN);
        if (!match) return null;
        const orderName = decodeSegment(match[1]).trim();
        const planName = decodeSegment(match[2]).trim();
        const extra = decodeSegment(match[3] || "").trim().toLowerCase();
        if (!orderName || !planName) return null;
        if (extra && extra !== "source") return null;
        return {
            boardEditor: true,
            orderName,
            planName,
            sourceOnly: extra === "source",
        };
    };

    const cncSheetRoute = (pathname) => {
        const value = normalizePath(pathname);
        const match = value.match(CNC_SHEET_PATTERN);
        if (!match) return null;
        const orderName = decodeSegment(match[1]).trim();
        const sheetNo = decodeSegment(match[2]).trim();
        if (!orderName || !sheetNo) return null;
        return { cncSheet: true, orderName, sheetNo };
    };

    const cncOrderRoute = (pathname) => {
        const value = normalizePath(pathname);
        const match = value.match(CNC_ORDER_PATTERN);
        if (!match) return null;
        const orderName = decodeSegment(match[1]).trim();
        if (!orderName) return null;
        return { cncOrder: true, orderName };
    };

    const operationalDeskPath = (pathname) => {
        const sheet = cncSheetRoute(pathname);
        if (sheet) {
            return `/desk/cnc-sheet-settings/${encodeURIComponent(sheet.orderName)}/${encodeURIComponent(sheet.sheetNo)}`;
        }
        const order = cncOrderRoute(pathname);
        if (order) return `/desk/cnc-order-settings/${encodeURIComponent(order.orderName)}`;
        return "";
    };

    const api = Object.freeze({
        isDcoPath: (pathname) => Boolean(route(pathname)),
        isListPath: (pathname) => Boolean(route(pathname)?.list),
        orderNameFromPath: (pathname) => route(pathname)?.orderName || "",
        isBoardEditorPath: (pathname) => Boolean(boardEditorRoute(pathname)),
        boardEditorFromPath: (pathname) => boardEditorRoute(pathname),
        boardEditorDeskPath: (pathname) => {
            const parsed = boardEditorRoute(pathname);
            if (!parsed) return "";
            const parts = ["desk", "board-editor", parsed.orderName, parsed.planName];
            if (parsed.sourceOnly) parts.push("source");
            return `/${parts.map((part, index) => (index < 2 ? part : encodeURIComponent(part))).join("/")}`;
        },
        isCncSheetPath: (pathname) => Boolean(cncSheetRoute(pathname)),
        isCncOrderPath: (pathname) => Boolean(cncOrderRoute(pathname)),
        cncSheetFromPath: (pathname) => cncSheetRoute(pathname),
        cncOrderFromPath: (pathname) => cncOrderRoute(pathname),
        operationalDeskPath,
        isOfflinePageName: (pageName) => OFFLINE_PAGES.includes(String(pageName || "").trim()),
        offlinePageNames: () => OFFLINE_PAGES.slice(),
        isOfflineDeskPath: (pathname) => Boolean(
            route(pathname) || boardEditorRoute(pathname) || cncSheetRoute(pathname) || cncOrderRoute(pathname)
        ),
        route,
        boardEditorRoute,
        cncSheetRoute,
        cncOrderRoute,
        prefix: PREFIX,
        deskDocumentKey: (site, user) => scopedCacheKey("desk_document", site, user),
        doctypeMetaKey: (site, user, doctype) => scopedCacheKey("doctype_meta", site, user, doctype),
        listSettingsKey: (site, user) => scopedCacheKey("list_settings", site, user),
        pageDocKey: (site, user, pageName) => scopedCacheKey("page_doc", site, user, pageName),
    });
    const global = typeof self !== "undefined" ? self : window;
    global.AlmdinaDcoOfflineRoute = api;
})();
