(() => {
    "use strict";
    const PREFIX = /^\/desk\/almdina-erp\/door-cutting-order(?:\/([^/?#]+))?\/?$/i;
    const route = (pathname) => {
        const value = String(pathname || "");
        const match = value.match(PREFIX);
        if (!match) return null;
        let orderName = "";
        if (match[1]) {
            try { orderName = decodeURIComponent(match[1]); } catch (_) { orderName = ""; }
        }
        return { list: !orderName, orderName: orderName.trim() };
    };
    const api = Object.freeze({
        isDcoPath: (pathname) => Boolean(route(pathname)),
        isListPath: (pathname) => Boolean(route(pathname)?.list),
        orderNameFromPath: (pathname) => route(pathname)?.orderName || "",
        route,
        prefix: "/desk/almdina-erp/door-cutting-order",
    });
    const global = typeof self !== "undefined" ? self : window;
    global.AlmdinaDcoOfflineRoute = api;
})();
