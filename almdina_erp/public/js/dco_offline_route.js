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

    const parseUrl = (value, base) => {
        try {
            return new URL(String(value || ""), base || "http://localhost");
        } catch (_) {
            return null;
        }
    };

    const isDynamicAssetParam = (name, value) => {
        const key = String(name || "");
        const token = String(value || "");
        if (key === "_") return true;
        // Frappe AssetManager appends Date.now() in developer mode and
        // assets.json mtime / build_version in production. Those tokens are
        // cache busters, not content revisions.
        if ((key === "v" || key === "ver") && /^\d{10,}(\.\d+)?$/.test(token)) return true;
        return false;
    };

    const isContentHashedAssetPath = (pathname) => {
        const path = String(pathname || "");
        return /\.bundle\.[A-Za-z0-9_-]+\.(js|css)$/i.test(path)
            || /\/dist\/[^/]+\.[A-Za-z0-9]{8,}\.(js|css)$/i.test(path);
    };

    const assetIdentitySignature = (value, base) => {
        const url = parseUrl(value, base);
        if (!url || !url.pathname.startsWith("/assets/")) return "";
        const kept = [];
        url.searchParams.forEach((paramValue, name) => {
            if (!isDynamicAssetParam(name, paramValue)) kept.push([name, paramValue]);
        });
        kept.sort((left, right) => left[0].localeCompare(right[0]) || left[1].localeCompare(right[1]));
        if (!kept.length) return url.pathname;
        return `${url.pathname}?${kept.map(([name, paramValue]) => `${name}=${paramValue}`).join("&")}`;
    };

    const canonicalAssetUrl = (value, base) => {
        const signature = assetIdentitySignature(value, base);
        if (!signature) return "";
        const url = parseUrl(value, base);
        if (!url) return "";
        return `${url.origin}${signature}`;
    };

    const assetsAreCompatible = (requestUrl, cachedUrl, base) => {
        const request = parseUrl(requestUrl, base);
        const cached = parseUrl(cachedUrl, base);
        if (!request || !cached) return false;
        if (!request.pathname.startsWith("/assets/") || request.pathname !== cached.pathname) return false;
        const requestIdentity = assetIdentitySignature(request.href, base);
        const cachedIdentity = assetIdentitySignature(cached.href, base);
        return Boolean(requestIdentity) && requestIdentity === cachedIdentity;
    };

    const selectCompatibleCachedAssetUrl = (requestUrl, cachedUrls, base) => {
        const request = parseUrl(requestUrl, base);
        if (!request || !request.pathname.startsWith("/assets/")) return "";
        const candidates = Array.isArray(cachedUrls) ? cachedUrls : [];
        const requestHref = request.href;
        for (const candidate of candidates) {
            const cached = parseUrl(candidate, base);
            if (cached && cached.href === requestHref) return cached.href;
        }
        const canonical = canonicalAssetUrl(requestHref, base);
        if (canonical) {
            for (const candidate of candidates) {
                const cached = parseUrl(candidate, base);
                if (cached && cached.href === canonical) return cached.href;
            }
        }
        for (const candidate of candidates) {
            if (assetsAreCompatible(requestHref, candidate, base)) {
                const cached = parseUrl(candidate, base);
                return cached ? cached.href : String(candidate || "");
            }
        }
        return "";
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
        isDynamicAssetParam,
        isContentHashedAssetPath,
        assetIdentitySignature,
        canonicalAssetUrl,
        assetsAreCompatible,
        selectCompatibleCachedAssetUrl,
    });
    const global = typeof self !== "undefined" ? self : window;
    global.AlmdinaDcoOfflineRoute = api;
})();
