(() => {
    "use strict";
    const PREFIX = "/desk/almdina-erp/door-cutting-order";
    const PREFIX_PATTERN = /^\/desk\/almdina-erp\/door-cutting-order(?:\/(.*))?$/i;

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

    const api = Object.freeze({
        isDcoPath: (pathname) => Boolean(route(pathname)),
        isListPath: (pathname) => Boolean(route(pathname)?.list),
        orderNameFromPath: (pathname) => route(pathname)?.orderName || "",
        route,
        prefix: PREFIX,
        deskDocumentKey: (site, user) => scopedCacheKey("desk_document", site, user),
        doctypeMetaKey: (site, user, doctype) => scopedCacheKey("doctype_meta", site, user, doctype),
        listSettingsKey: (site, user) => scopedCacheKey("list_settings", site, user),
    });
    const global = typeof self !== "undefined" ? self : window;
    global.AlmdinaDcoOfflineRoute = api;
})();
