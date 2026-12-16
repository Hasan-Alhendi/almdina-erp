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
    const ALLOWED_TERMS_TAGS = new Set([
        "p", "br", "strong", "b", "em", "i", "u", "s", "strike", "del", "sub", "sup", "span",
        "ol", "ul", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "a",
        "table", "thead", "tbody", "tfoot", "tr", "th", "td",
    ]);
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

    const TERMS_FONT_SIZES = new Set([
        "8px", "9px", "10px", "11px", "12px", "13px", "14px", "15px", "16px",
        "18px", "20px", "22px", "24px", "32px", "36px", "40px", "48px",
        "54px", "64px", "96px", "128px",
    ]);
    const TERMS_STYLE_ORDER = [
        "text-align", "direction", "color", "background-color", "font-size",
        "font-weight", "font-style", "text-decoration", "padding-inline-start",
    ];
    const TERMS_NAMED_COLORS = {
        black: [0, 0, 0],
        blue: [0, 0, 255],
        gray: [128, 128, 128],
        grey: [128, 128, 128],
        green: [0, 128, 0],
        orange: [255, 165, 0],
        red: [255, 0, 0],
        white: [255, 255, 255],
        yellow: [255, 255, 0],
    };

    function termsAttribute(source, name) {
        const match = String(source || "").match(new RegExp(
            `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
            "i"
        ));
        return match ? String(match[1] || match[2] || match[3] || "") : "";
    }

    function termsLuminance(red, green, blue) {
        const linear = (channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
    }

    function termsHexChannels(value) {
        if (!/^#[0-9a-f]{6}$/i.test(value || "")) return null;
        return [
            Number.parseInt(value.slice(1, 3), 16),
            Number.parseInt(value.slice(3, 5), 16),
            Number.parseInt(value.slice(5, 7), 16),
        ];
    }

    function termsCanonicalColor(value) {
        const text = String(value || "").trim().toLowerCase();
        if (!text || /url\s*\(|expression\s*\(|var\s*\(|attr\s*\(|!important|\\|@|<|>|"|'/i.test(text)) return "";
        const named = TERMS_NAMED_COLORS[text];
        if (named) return `#${named.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
        const hex = text.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
        if (hex) {
            let digits = hex[1];
            if (digits.length === 8) {
                if (digits.slice(6) !== "ff") return "";
                digits = digits.slice(0, 6);
            } else if (digits.length === 4) {
                if (digits[3] !== "f") return "";
                digits = digits.slice(0, 3);
            }
            if (digits.length === 3) digits = digits.split("").map((channel) => channel + channel).join("");
            return `#${digits}`;
        }
        const rgb = text.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+)\s*)?\)$/i);
        if (!rgb) return "";
        const channels = [rgb[1], rgb[2], rgb[3]].map((channel) => Number(channel));
        if (channels.some((channel) => channel > 255)) return "";
        const alpha = rgb[4];
        if (alpha && alpha !== "1" && alpha !== "1.0") {
            if (alpha === "0") return "";
            return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
        }
        return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }

    function termsStyleMap(styleValue, classValue) {
        const styles = {};
        String(styleValue || "").split(";").forEach((declaration) => {
            if (!declaration.includes(":") || /url\s*\(|expression\s*\(|var\s*\(|attr\s*\(|!important|\\|@|<|>|"|'/i.test(declaration)) return;
            const splitAt = declaration.indexOf(":");
            const name = declaration.slice(0, splitAt).trim().toLowerCase();
            const value = declaration.slice(splitAt + 1).trim().toLowerCase();
            if (name === "text-align" && TERMS_ALIGNMENTS[value] && !value.startsWith("ql-align-")) styles["text-align"] = value;
            else if (name === "direction" && (value === "rtl" || value === "ltr")) styles.direction = value;
            else if (name === "color" || name === "background-color") {
                const color = termsCanonicalColor(value);
                if (color) styles[name] = color;
            } else if (name === "font-size" && TERMS_FONT_SIZES.has(value)) styles["font-size"] = value;
            else if (name === "font-weight" && (value === "bold" || value === "700")) styles["font-weight"] = "bold";
            else if (name === "font-style" && value === "italic") styles["font-style"] = "italic";
            else if (name === "padding-inline-start" && /^(?:1\.5|3|4\.5|6|7\.5|9|10\.5|12)em$/.test(value)) {
                styles["padding-inline-start"] = value;
            }
            else if (name === "text-decoration") {
                const tokens = value.split(/\s+/).filter((token) => token === "underline" || token === "line-through");
                if (tokens.length) {
                    styles["text-decoration"] = ["underline", "line-through"].filter((token) => tokens.includes(token)).join(" ");
                }
            }
        });
        let indent = 0;
        String(classValue || "").split(/\s+/).forEach((token) => {
            const name = token.toLowerCase();
            if (name.startsWith("ql-align-") && TERMS_ALIGNMENTS[name] && !styles["text-align"]) {
                styles["text-align"] = TERMS_ALIGNMENTS[name];
            }
            const level = name.match(/^ql-indent-([1-8])$/);
            if (level) indent = Math.max(indent, Number(level[1]));
        });
        if (indent) styles["padding-inline-start"] = `${Number((indent * 1.5).toFixed(1)).toString().replace(/\.0$/, "")}em`;
        const foreground = termsHexChannels(styles.color);
        if (foreground && termsLuminance(...foreground) >= 0.9) {
            const background = termsHexChannels(styles["background-color"]);
            if (!(background && termsLuminance(...background) < 0.35)) delete styles.color;
        }
        return styles;
    }

    function termsHref(value) {
        const href = String(value || "").trim();
        const lowered = href.toLowerCase();
        if (!href || href.length > 2000) return "";
        if (/^(javascript|data|vbscript|file):/i.test(lowered)) return "";
        if (/[\n\r\t<>"' ]/.test(href)) return "";
        if (/^(https?:|mailto:)/i.test(href) || (href.startsWith("/") && !href.startsWith("//") && !href.startsWith("/\\"))) {
            return escapeTermsText(href);
        }
        return "";
    }

    function termsTableSpan(value) {
        if (!/^\d+$/.test(String(value || ""))) return "";
        const number = Number(value);
        return number >= 1 && number <= 12 ? String(number) : "";
    }

    function termsAttributes(tag, raw) {
        const source = String(raw || "");
        const direction = termsAttribute(source, "dir").toLowerCase();
        const styles = termsStyleMap(termsAttribute(source, "style"), termsAttribute(source, "class"));
        const href = tag === "a" ? termsHref(termsAttribute(source, "href")) : "";
        if (tag === "a" && !href) return null;
        const renderedStyle = TERMS_STYLE_ORDER
            .filter((name) => styles[name])
            .map((name) => `${name}: ${styles[name]}`)
            .join("; ");
        let rendered = "";
        if (direction === "rtl" || direction === "ltr") rendered += ` dir="${direction}"`;
        if (tag === "a") rendered += ` href="${href}" rel="noopener noreferrer"`;
        if (tag === "td" || tag === "th") {
            const colspan = termsTableSpan(termsAttribute(source, "colspan"));
            const rowspan = termsTableSpan(termsAttribute(source, "rowspan"));
            if (colspan) rendered += ` colspan="${colspan}"`;
            if (rowspan) rendered += ` rowspan="${rowspan}"`;
        }
        if (renderedStyle) rendered += ` style="${renderedStyle}"`;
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
            const rendered = termsAttributes(tag, attrText);
            if (rendered === null) continue;
            html += `<${tag}${rendered}>`;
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