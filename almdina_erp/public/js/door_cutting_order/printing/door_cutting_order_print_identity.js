(() => {
    "use strict";

    const METHOD = "almdina_erp.almdina_erp.services.production_settings_service.get_print_identity";
    const FALLBACK = Object.freeze({
        print_factory_name: "مجمع المدينة المنورة التجاري",
        print_factory_description: "الواح هايغلوس - فورميكا - cnc - ليزر - قشر",
        print_factory_address: "دمشق - ببيلا - طريق السيدة زينب",
        print_factory_contacts: "",
        print_factory_terms_html: "",
    });
    const ALLOWED_TERMS_TAGS = new Set(["p", "br", "strong", "b", "em", "i", "ol", "ul", "li"]);
    const DROPPED_TERMS_TAGS = new Set([
        "script", "style", "iframe", "object", "embed", "svg", "math",
        "link", "meta", "textarea", "noscript",
    ]);
    const TERMS_ALIGNMENTS = {
        left: "left",
        right: "right",
        center: "center",
        justify: "justify",
        start: "start",
        end: "end",
        "ql-align-left": "left",
        "ql-align-right": "right",
        "ql-align-center": "center",
        "ql-align-justify": "justify",
    };

    let cachedIdentity = null;
    let pendingRequest = null;

    function clean(value) {
        return String(value ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    }

    function escapeTermsText(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    function decodeTermsText(value) {
        return String(value ?? "")
            .replace(/&#(\d+);/g, (match, code) => {
                const number = Number(code);
                return number > 0 && number < 1114112 ? String.fromCodePoint(number) : match;
            })
            .replace(/&#x([0-9a-f]+);/gi, (match, code) => {
                const number = Number.parseInt(code, 16);
                return number > 0 && number < 1114112 ? String.fromCodePoint(number) : match;
            })
            .replace(/&nbsp;/gi, "\u00a0")
            .replace(/&quot;/gi, "\"")
            .replace(/&apos;/gi, "'")
            .replace(/&lt;/gi, "<")
            .replace(/&gt;/gi, ">")
            .replace(/&amp;/gi, "&");
    }

    function termsAlignment(styleValue, classValue) {
        const style = String(styleValue || "").match(/^\s*text-align\s*:\s*([a-z-]+)\s*;?\s*$/i);
        if (style && TERMS_ALIGNMENTS[style[1].toLowerCase()] && !style[1].toLowerCase().startsWith("ql-align-")) {
            return TERMS_ALIGNMENTS[style[1].toLowerCase()];
        }
        for (const token of String(classValue || "").split(/\s+/)) {
            const name = token.toLowerCase();
            if (name.startsWith("ql-align-") && TERMS_ALIGNMENTS[name]) return TERMS_ALIGNMENTS[name];
        }
        return "";
    }

    function termsAttributes(raw) {
        const source = String(raw || "");
        const dirMatch = source.match(/\bdir\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
        const styleMatch = source.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
        const classMatch = source.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
        const direction = String((dirMatch && (dirMatch[1] || dirMatch[2] || dirMatch[3])) || "").toLowerCase();
        const alignment = termsAlignment(
            styleMatch && (styleMatch[1] || styleMatch[2] || styleMatch[3]),
            classMatch && (classMatch[1] || classMatch[2] || classMatch[3])
        );
        let rendered = "";
        if (direction === "rtl" || direction === "ltr") rendered += ` dir="${direction}"`;
        if (alignment) rendered += ` style="text-align: ${alignment}"`;
        return rendered;
    }

    function sanitize(value) {
        const source = clean(value);
        if (!source) return "";
        let index = 0;
        let html = "";
        const stack = [];
        let dropping = "";
        while (index < source.length) {
            if (source[index] !== "<") {
                const next = source.indexOf("<", index);
                const text = source.slice(index, next === -1 ? source.length : next);
                if (!dropping) html += escapeTermsText(decodeTermsText(text));
                index = next === -1 ? source.length : next;
                continue;
            }
            if (source.startsWith("<!--", index)) {
                const end = source.indexOf("-->", index + 4);
                index = end === -1 ? source.length : end + 3;
                continue;
            }
            const close = source.indexOf(">", index + 1);
            if (close === -1) {
                if (!dropping) html += escapeTermsText(decodeTermsText(source.slice(index)));
                break;
            }
            const token = source.slice(index + 1, close).trim();
            index = close + 1;
            if (!token) continue;
            const isEnd = token.startsWith("/");
            const isSelfClosing = /\/\s*$/.test(token);
            const body = token.replace(/^\//, "").replace(/\/\s*$/, "").trim();
            const nameMatch = body.match(/^([a-zA-Z0-9:-]+)/);
            const tag = nameMatch ? nameMatch[1].toLowerCase() : "";
            const attrText = nameMatch ? body.slice(nameMatch[0].length) : "";
            if (!tag) continue;
            if (DROPPED_TERMS_TAGS.has(tag)) {
                if (isEnd) {
                    if (dropping === tag) dropping = "";
                } else if (!isSelfClosing) {
                    dropping = tag;
                }
                continue;
            }
            if (dropping) continue;
            if (isEnd) {
                if (!ALLOWED_TERMS_TAGS.has(tag) || tag === "br") continue;
                const at = stack.lastIndexOf(tag);
                if (at === -1) continue;
                while (stack.length > at) html += `</${stack.pop()}>`;
                continue;
            }
            if (!ALLOWED_TERMS_TAGS.has(tag)) continue;
            if (tag === "br") {
                html += "<br>";
                continue;
            }
            html += `<${tag}${termsAttributes(attrText)}>`;
            if (!isSelfClosing) stack.push(tag);
        }
        while (stack.length) html += `</${stack.pop()}>`;
        const visible = html
            .replace(/<[^>]+>/g, " ")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        return visible ? html.trim() : "";
    }

    function normalize(payload) {
        const source = payload && typeof payload === "object" ? payload : {};
        return Object.freeze({
            print_factory_name: clean(source.print_factory_name) || FALLBACK.print_factory_name,
            print_factory_description: clean(source.print_factory_description) || FALLBACK.print_factory_description,
            print_factory_address: clean(source.print_factory_address) || FALLBACK.print_factory_address,
            print_factory_contacts: clean(source.print_factory_contacts),
            print_factory_terms_html: sanitize(source.print_factory_terms_html),
        });
    }

    async function fetchIdentity() {
        const response = await frappe.call({ method: METHOD });
        return normalize(response && response.message);
    }

    async function get(options = {}) {
        if (options.force === true) cachedIdentity = null;
        if (cachedIdentity) return cachedIdentity;
        if (!pendingRequest) {
            pendingRequest = fetchIdentity()
                .then(identity => {
                    cachedIdentity = identity;
                    return identity;
                })
                .catch(error => {
                    console.warn("Factory print identity could not be loaded; using configured defaults.", error);
                    cachedIdentity = normalize(FALLBACK);
                    return cachedIdentity;
                })
                .finally(() => {
                    pendingRequest = null;
                });
        }
        return pendingRequest;
    }

    function fallback() {
        return normalize(FALLBACK);
    }

    function clear() {
        cachedIdentity = null;
        pendingRequest = null;
    }

    window.AlmdinaFactoryPrintIdentity = Object.freeze({ get, fallback, clear, sanitize });
})();