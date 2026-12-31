(() => {
    "use strict";

    function esc(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function contactLines(value) {
        return String(value || "")
            .split(/\r?\n/)
            .map(line => line.trim())
            .filter(Boolean);
    }

    function headerHtml(identity = {}, options = {}) {
        const contacts = contactLines(identity.print_factory_contacts);
        const title = String(options.title || "").trim();
        const reference = String(options.reference || "").trim();
        const date = String(options.date || "").trim();
        const meta = String(options.meta || "").trim();
        const badge = String(options.badge || "").trim();
        const badgeClass = String(options.badgeClass || "").trim();

        return `<header class="dco-unified-print-header">
            <div class="dco-unified-print-brand">
                <div class="dco-unified-print-factory-name">${esc(identity.print_factory_name || "")}</div>
                <div class="dco-unified-print-factory-description">${esc(identity.print_factory_description || "")}</div>
                <div class="dco-unified-print-factory-address">${esc(identity.print_factory_address || "")}</div>
                ${contacts.length ? `<div class="dco-unified-print-factory-contacts">${contacts.map(line => `<span>${esc(line)}</span>`).join("")}</div>` : ""}
            </div>
            <div class="dco-unified-print-document">
                <h1>${esc(title)}</h1>
                ${reference ? `<div class="dco-unified-print-reference">${esc(reference)}</div>` : ""}
                ${date ? `<div class="dco-unified-print-date">${esc(date)}</div>` : ""}
                ${meta ? `<div class="dco-unified-print-meta">${esc(meta)}</div>` : ""}
                ${badge ? `<div class="dco-unified-print-badge ${esc(badgeClass)}">${esc(badge)}</div>` : ""}
            </div>
        </header>`;
    }


    // Same families, files, and weights as public/fonts/masar-print/manifest.json.
    const PRINT_FONT_STACK = 'Inter, "IBM Plex Sans Arabic", Tahoma, "Segoe UI", Arial, sans-serif';
    const PRINT_SVG_FONT_FAMILY = "Inter, 'IBM Plex Sans Arabic', Tahoma, 'Segoe UI', Arial, sans-serif";

    function fontCss() {
        return `
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-Regular.ttf") format("truetype");font-style:normal;font-weight:400;font-display:swap}
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-SemiBold.ttf") format("truetype");font-style:normal;font-weight:600;font-display:swap}
            @font-face{font-family:"IBM Plex Sans Arabic";src:url("/assets/almdina_erp/fonts/masar-print/IBMPlexSansArabic-Bold.ttf") format("truetype");font-style:normal;font-weight:700;font-display:swap}
            @font-face{font-family:"Inter";src:url("/assets/almdina_erp/fonts/masar-print/Inter-Variable.ttf") format("truetype");font-style:normal;font-weight:100 900;font-display:swap}
        `;
    }

    function documentUsesWeight(doc, weight) {
        const text = Array.from(doc.querySelectorAll("style"))
            .map(node => node.textContent || "")
            .join("\n")
            .replace(/@font-face\s*\{[^}]*\}/g, "");
        return new RegExp(`font-weight:\\s*${weight}\\b`).test(text);
    }

    function whenDocumentFontsReady(doc) {
        const fonts = doc && doc.fonts;
        if (!fonts || typeof fonts.load !== "function" || typeof fonts.check !== "function") {
            return Promise.resolve(false);
        }
        const needsSemibold = documentUsesWeight(doc, 600);
        const jobs = [
            ["400 12px Inter", "A"],
            ["700 12px Inter", "A"],
            ['400 12px "IBM Plex Sans Arabic"', "ع"],
            ['700 12px "IBM Plex Sans Arabic"', "ع"],
        ];
        if (needsSemibold) jobs.push(['600 12px "IBM Plex Sans Arabic"', "ع"]);
        const facesReady = () => {
            try {
                return Boolean(
                    fonts.check('700 12px "IBM Plex Sans Arabic"', "ع")
                    && fonts.check("400 12px Inter", "A")
                    && (!needsSemibold || fonts.check('600 12px "IBM Plex Sans Arabic"', "ع"))
                );
            } catch (error) {
                return false;
            }
        };
        let pending;
        try {
            pending = Promise.all(jobs.map(([spec, sample]) => fonts.load(spec, sample).catch(() => null)));
        } catch (error) {
            return Promise.resolve(false);
        }
        const checked = pending.then(facesReady);
        const ceiling = new Promise(resolve => setTimeout(() => resolve(facesReady()), 8000));
        return Promise.race([checked, ceiling]);
    }

    const FOOTER_PHONE = "0983876811";
    // Generated from public/images/masar/MASAR-print-horizontal.svg.
    // Keep the approved SVG as the source of truth; the parity test rejects drift.
    // Inline at document creation: print margin boxes must not fetch a URL at paint time.
    const FOOTER_LOGO_BASE64 = [
        "PD94bWwgdmVyc2lvbj0nMS4wJyBlbmNvZGluZz0nVVRGLTgnPz4KPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdC",
        "b3g9IjEwMCAxMDAgMTM3Mi45MjYgMzQwIiB3aWR0aD0iMjRtbSIgaGVpZ2h0PSI2bW0iIHJvbGU9ImltZyI+CiAgPHRpdGxlPk1BU0FSIHwg2YXY",
        "s9in2LEg4oCUIGhvcml6b250YWwgcHJpbnQg4oCUIG5vIHRhZ2xpbmU8L3RpdGxlPgogIDxnIGlkPSJsYXlvdXQtMSIgdHJhbnNmb3JtPSJ0cmFu",
        "c2xhdGUoODM3Ljk3MDAwIDE1NS4yNDgwMikgc2NhbGUoMC43NjYyMDM0NSkgdHJhbnNsYXRlKC0yNTEuMDAwMDAgLTIyMS4wMDkwMCkiPjxnIGlk",
        "PSJzeW1ib2wtbmF2eSIgZmlsbD0iIzBkMjIzYiI+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBkPSJNODkyLjgzIDU2Ni44NiBDODg1LjA2IDU2",
        "Ni4wNyA4NzUuNTggNTYxLjkxIDg2OS4zMSA1NTYuNTQgQzg2My43OCA1NTEuNzkgODU4LjgzIDU0NC4xMiA4NDMuNDggNTE2LjUwIEM4MTYuODgg",
        "NDY4LjYzIDgwNy42NCA0NTIuMzEgNzg0Ljc1IDQxMi42OCBMNzc2Ljc3IDM5OC44NiA3ODMuNTkgMzg3LjY4IEM3ODcuMzQgMzgxLjUzIDc5OS4y",
        "MCAzNjIuNzcgODA5Ljk0IDM0Ni4wMCBDODMwLjc5IDMxMy40MyA4MzguMjQgMzA0LjM0IDg1MS4xOSAyOTUuNjYgQzg2NS4xMSAyODYuMzIgODgz",
        "LjY4IDI4My42NCA4OTUuMjIgMjg5LjMxIEM5MDUuODQgMjk0LjUyIDkwNy4xMyAyOTYuNjQgOTU5LjcyIDM5NS4wMCBDOTgzLjI4IDQzOS4wNiAx",
        "MDAwLjIzIDQ2OS45NiAxMDIxLjk5IDUwOC41MCBDMTA0Ny40NiA1NTMuNjIgMTA1NC4yNCA1NjYuMTAgMTA1My42MCA1NjYuNzMgQzEwNTIuNzYg",
        "NTY3LjU3IDkwMS4wOCA1NjcuNjkgODkyLjgzIDU2Ni44NiBaIE0yNTEuMDAgNTY1Ljk3IEMyNTEuMDAgNTYzLjI0IDMwMi4zMCA0NzYuMzQgMzM0",
        "LjUxIDQyNC41MCBDNDA1LjA3IDMxMC45NCA0MzkuMzkgMjU2Ljc3IDQ0NS44NSAyNDguNzIgQzQ1NS4xOSAyMzcuMTAgNDcwLjEwIDIyNy40OCA0",
        "ODUuMDAgMjIzLjQ2IEM0OTQuNTAgMjIwLjg5IDU2OC4xMyAyMjAuMDUgNTgxLjQ4IDIyMi4zNiBDNjAwLjg4IDIyNS43MCA2MTAuODUgMjMzLjU3",
        "IDYyNy45NSAyNTkuMDAgQzYzMy42OCAyNjcuNTIgNjQyLjM1IDI4MC4yNSA2NDcuMjIgMjg3LjI5IEM2NTIuMzIgMjk0LjY2IDY1NS43OCAzMDAu",
        "NTkgNjU1LjM4IDMwMS4yOSBDNjU1LjAwIDMwMS45NSA2NTEuMTEgMzA4LjAxIDY0Ni43MyAzMTQuNzUgTDYzOC43NyAzMjcuMDAgNjEyLjg0IDMy",
        "Ny4wMCBDNTgzLjQ2IDMyNy4wMCA1NzYuMzAgMzI3Ljk2IDU2NC4xOSAzMzMuNTUgQzU1My40MCAzMzguNTMgNTQ0LjQ0IDM0NS44MSA1MzYuNTUg",
        "MzU2LjAwIEM1MzEuNTYgMzYyLjQ1IDUyNi4xNiAzNzEuMTMgNDY3LjcyIDQ2Ni41MCBDNDI2LjUzIDUzMy43MyA0MjEuNDkgNTQxLjUyIDQxNC4x",
        "NyA1NDkuMjAgQzQwNS41OCA1NTguMjEgMzk5LjMzIDU2Mi40OCAzOTAuOTEgNTY1LjExIEMzODUuMTkgNTY2Ljg5IDM4MC43NyA1NjcuMDAgMzE3",
        "LjkxIDU2Ny4wMCBDMjcyLjQ3IDU2Ny4wMCAyNTEuMDAgNTY2LjY3IDI1MS4wMCA1NjUuOTcgWiIvPjwvZz4KICA8ZyBpZD0ic3ltYm9sLWJsdWUi",
        "IGZpbGw9IiMwMDYyZmMiPjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgZD0iTTQ3My4wMCA1NjcuMDIgQzQ3My4wMCA1NjYuNjcgNDc1LjY2IDU2",
        "NS41OCA0NzguOTEgNTY0LjYxIEM0ODYuMjkgNTYyLjQwIDQ5Ny41MCA1NTUuODQgNTA2LjAwIDU0OC43NyBDNTE3LjMxIDUzOS4zNSA1MjQuNzQg",
        "NTI5LjMwIDU1NC4yNSA0ODMuNTAgQzU2NC41MyA0NjcuNTUgNTc4LjQ3IDQ0Ni4wOCA1ODUuMjIgNDM1LjgwIEM1OTEuOTcgNDI1LjUxIDYwMi40",
        "NCA0MDkuNTQgNjA4LjQ4IDQwMC4zMCBDNjE0LjUyIDM5MS4wNiA2MjYuMjUgMzczLjE1IDYzNC41NCAzNjAuNTAgQzY0Mi44NCAzNDcuODUgNjUx",
        "Ljk1IDMzMy45MCA2NTQuNzggMzI5LjUwIEM2NjYuMTAgMzExLjkzIDY3My43MCAzMDEuNDUgNjgwLjA2IDI5NC42NCBDNjkyLjczIDI4MS4wOSA3",
        "MTAuOTYgMjcwLjA5IDcyOC44OCAyNjUuMTkgTDczOC41MCAyNjIuNTYgNzkzLjUwIDI2Mi41MyBDODQyLjU3IDI2Mi41MCA4NDkuMzkgMjYyLjY5",
        "IDg1Ni43NiAyNjQuMjggQzg2NC44MSAyNjYuMDIgODc3LjAwIDI3MC42MSA4NzcuMDAgMjcxLjkxIEM4NzcuMDAgMjcyLjI2IDg3My43NCAyNzIu",
        "NjEgODY5Ljc1IDI3Mi42NyBDODQ1LjU2IDI3My4wOCA4MjYuMjcgMjg2LjUwIDgwNi43OCAzMTYuNTAgQzc5NS44NSAzMzMuMzMgNzU2LjIxIDM5",
        "Ni4wMyA3MzkuNDYgNDIzLjAwIEM2OTcuOTQgNDg5Ljg1IDY3NS4yMyA1MjYuMTUgNjcwLjY2IDUzMy4wMCBDNjYwLjg2IDU0Ny42OSA2NDYuMTEg",
        "NTU5LjYzIDYzMS44NiA1NjQuNDEgTDYyNC40NSA1NjYuOTAgNTQ4LjczIDU2Ny4yOCBDNTA3LjA4IDU2Ny40OSA0NzMuMDAgNTY3LjM3IDQ3My4w",
        "MCA1NjcuMDIgWiIvPjwvZz4KICA8L2c+CiAgPGcgaWQ9ImxheW91dC0yIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgxMTkuOTcwMDAgMTE5Ljk3MDAw",
        "KSBzY2FsZSgwLjczNDQ2MzI4KSB0cmFuc2xhdGUoLTE4NS41MDAwMCAtNjIxLjUwMDAwKSI+PGcgaWQ9ImFyYWJpYy13b3JkbWFyayIgZmlsbD0i",
        "IzBkMjIzYiI+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBkPSJNMTg5LjgyIDg3NC40OSBDMTg4LjU3IDg3My4yMyAyMTkuMDEgODIzLjk1IDIy",
        "MS42NiA4MjIuOTQgQzIyMy4wMiA4MjIuNDIgMjM2LjM2IDgyMS45OSAyNTEuMzIgODIxLjk4IEMyODIuMjkgODIxLjk1IDI4My43MSA4MjEuNjYg",
        "MjkwLjI3IDgxNC4wMCBDMjk3LjQwIDgwNS42NiAyOTcuMzUgODA2LjI2IDI5Ni45MCA3NDQuNTQgTDI5Ni41MCA2ODkuNTAgMzI0LjAwIDY4OS41",
        "MCBMMzUxLjUwIDY4OS41MCAzNTIuMjggNzMzLjUwIEMzNTMuMjUgNzg3LjYyIDM1Mi44MSA4MDguMzggMzUwLjU0IDgxNi4zOCBDMzQ0LjYwIDgz",
        "Ny4yOSAzMjcuNjUgODU3LjY5IDMwOC41MCA4NjYuOTggQzI5My4yMSA4NzQuNDAgMjk0LjE2IDg3NC4yOSAyMzkuNDggODc0Ljc0IEMyMTIuNTIg",
        "ODc0Ljk1IDE5MC4xOCA4NzQuODQgMTg5LjgyIDg3NC40OSBaIE00MjAuMDAgODM4LjQyIEM0MDMuNTcgODM0LjExIDM4OC4xNSA4MjEuODcgMzgx",
        "LjU2IDgwNy45MiBDMzc0LjE4IDc5Mi4yOSAzNzQuNTAgNzk3LjA0IDM3NC41MCA3MDQuNTAgTDM3NC41MCA2MjEuNTAgNDAxLjUwIDYyMS41MCBM",
        "NDI4LjUwIDYyMS41MCA0MjkuMDAgNjk1LjAwIEM0MjkuNTUgNzc1Ljk3IDQyOS4yNiA3NzIuNDAgNDM1LjgwIDc3OS4zOCBDNDQyLjE3IDc4Ni4x",
        "NiA0MzkuOTEgNzg1Ljk1IDUwNy42NCA3ODUuOTggQzU2Ni4zNiA3ODYuMDAgNTY4Ljg3IDc4NS45MiA1NzEuMTQgNzg0LjA5IEw1NzMuNTAgNzgy",
        "LjE4IDU3NC4wMCA3MzUuODQgTDU3NC41MCA2ODkuNTAgNjAxLjUwIDY4OS41MCBMNjI4LjUwIDY4OS41MCA2MjguNzYgNzM2LjQxIEM2MjguOTQg",
        "NzY5LjAyIDYyOS4zNiA3ODMuNzMgNjMwLjEzIDc4NC42NiBDNjMxLjAwIDc4NS43MCA2MzUuOTMgNzg2LjAwIDY1Mi4zNyA3ODYuMDAgQzY3MS41",
        "MyA3ODUuOTkgNjczLjgwIDc4NS44MSA2NzYuNjkgNzg0LjA1IEM2ODIuNTYgNzgwLjQ3IDY4Mi40NiA3ODEuMzAgNjgzLjAwIDczMy41MCBMNjgz",
        "LjUwIDY4OS41MCA3MTAuNTAgNjg5LjUwIEw3MzcuNTAgNjg5LjUwIDczNy41OCA3MzcuNTAgTDczNy42NiA3ODUuNTAgNzU4LjA4IDc4NS43NSBD",
        "NzgwLjE3IDc4Ni4wMSA3ODEuNjQgNzg1Ljc0IDc4NS40MCA3ODAuNjggQzc4Ny40NCA3NzcuOTQgNzg3LjUxIDc3Ni41NyA3ODguMDAgNzMzLjY4",
        "IEw3ODguNTAgNjg5LjUwIDgxNS41MCA2ODkuNTAgTDg0Mi41MCA2ODkuNTAgODQzLjAwIDczNy41MCBMODQzLjUwIDc4NS41MCA4NTkuNzcgNzg1",
        "Ljc3IEM4NzkuMTggNzg2LjEwIDg3OS41NCA3ODUuOTIgODgyLjM2IDc3NC40NyBDODg5LjMyIDc0Ni4yNiA4OTcuNzIgNzE2LjU5IDkwMC4wOCA3",
        "MTEuODggQzkwNS41MyA3MDEuMDEgOTE2LjgyIDY5Mi42MyA5MjkuNTcgNjg5Ljk5IEM5MzIuOTkgNjg5LjI4IDk1MC41MiA2ODkuMDEgOTgwLjY0",
        "IDY4OS4yMCBMMTAyNi41MCA2ODkuNTAgMTAzMy4xNSA2OTIuMDkgQzEwNTAuNjMgNjk4Ljg5IDEwNjIuNTUgNzEyLjU4IDEwNjcuNDUgNzMxLjQ2",
        "IEMxMDY5LjYyIDczOS44MSAxMDY5LjY3IDc5MC44OCAxMDY3LjUyIDc5OC45NSBDMTA2Mi4zNyA4MTguMzQgMTA0Ny4zNCA4MzMuMzcgMTAyNy45",
        "NSA4MzguNTIgQzEwMjMuNjEgODM5LjY4IDEwMTQuMTUgODM5Ljk4IDk4MS42MiA4MzkuOTkgQzk0Mi40MiA4NDAuMDAgOTQwLjYwIDgzOS45MiA5",
        "MzcuNDkgODM3Ljk5IEM5MzQuMzYgODM2LjA2IDkzMS4xMSA4MzAuMjggOTI5LjQ3IDgyMy43NCBDOTI4LjQ1IDgxOS42NSA5MjcuNDEgODE5LjU5",
        "IDkyNS4wMCA4MjMuNDkgQzkyMi4xMCA4MjguMTkgOTE1LjY1IDgzMy4zNCA5MDguNDMgODM2LjcyIEw5MDIuNTAgODM5LjUwIDg2OS4yMSA4Mzku",
        "ODEgTDgzNS45MiA4NDAuMTIgODMyLjUyIDgzNi43MiBDODI5Ljg2IDgzNC4wNiA4MjguOTYgODMyLjE3IDgyOC40MyA4MjguMTYgQzgyOC4wNSA4",
        "MjUuMzIgODI3LjQ0IDgyMy4wMCA4MjcuMDcgODIzLjAwIEM4MjYuNzAgODIzLjAwIDgyNC44NCA4MjQuNjIgODIyLjk1IDgyNi42MCBDODE3Ljgy",
        "IDgzMS45NSA4MTIuMDcgODM1LjYyIDgwNS4yMCA4MzcuOTMgQzc5OS41MCA4MzkuODUgNzk2Ljc2IDg0MC4wMCA3NjYuOTkgODQwLjAwIEw3MzQu",
        "OTEgODQwLjAwIDczMi41MiA4MzcuNjEgQzczMS4wMCA4MzYuMDkgNzI5LjY2IDgzMi45OCA3MjguODYgODI5LjExIEM3MjguMTcgODI1Ljc1IDcy",
        "Ny4zMyA4MjMuMDAgNzI3LjAwIDgyMy4wMCBDNzI2LjY3IDgyMy4wMCA3MjQuNjMgODI0Ljg1IDcyMi40NSA4MjcuMTEgQzcxNy4yNyA4MzIuNDkg",
        "NzEyLjUxIDgzNS40NyA3MDUuMTEgODM3Ljk2IEM2OTkuNDQgODM5Ljg3IDY5Ni42NSA4NDAuMDAgNjYwLjE4IDg0MC4wMCBDNjIxLjQzIDg0MC4w",
        "MCA2MjEuMjggODM5Ljk5IDYxNy45MCA4MzcuNzMgQzYxNS4yOSA4MzUuOTkgNjE0LjA2IDgzNC4wOCA2MTIuNTkgODI5LjQ4IEM2MTEuNTQgODI2",
        "LjE5IDYxMC41NSA4MjMuMzMgNjEwLjM4IDgyMy4xMiBDNjEwLjIxIDgyMi45MSA2MDcuNTIgODI1LjA3IDYwNC40MCA4MjcuOTIgQzU5OC4wNSA4",
        "MzMuNzIgNTkzLjk5IDgzNi4wNCA1ODYuMDcgODM4LjM5IEM1NzguMzQgODQwLjY4IDQyOC43MSA4NDAuNzEgNDIwLjAwIDgzOC40MiBaIE0xMDAy",
        "LjAzIDc4NC40OCBDMTAwNy40MCA3ODEuNzEgMTAwOC4xOCA3NzguNjEgMTAwNy44MiA3NjEuNDMgTDEwMDcuNTAgNzQ2LjAzIDEwMDQuMjMgNzQy",
        "Ljc3IEwxMDAwLjk3IDczOS41MCA5NzcuNTMgNzM5LjIwIEM5NTEuMzYgNzM4Ljg2IDk0OS4yMCA3MzkuMjkgOTQ2LjQ3IDc0NS4zMCBDOTQ0LjQ1",
        "IDc0OS43NSA5MzUuOTMgNzg0LjA4IDkzNi41OCA3ODUuMTQgQzkzNi44OCA3ODUuNjEgOTUxLjA2IDc4Ni4wMCA5NjguMTEgNzg2LjAwIEM5OTMu",
        "ODUgNzg2LjAwIDk5OS42MCA3ODUuNzQgMTAwMi4wMyA3ODQuNDggWiIvPjwvZz4KICA8ZyBpZD0iZW5nbGlzaC13b3JkbWFyayIgZmlsbD0iIzBk",
        "MjIzYiI+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBkPSJNMzg1LjQ3IDk2MS43OSBDMzg1LjIwIDk2MS4wNyAzODUuMDkgOTQ2Ljk4IDM4NS4y",
        "MyA5MzAuNDkgTDM4NS41MCA5MDAuNTAgMzkxLjAzIDkwMC4yMSBMMzk2LjU2IDg5OS45MSA0MDkuMzYgOTE3LjA5IEM0MjEuMzEgOTMzLjEyIDQy",
        "Mi4yOCA5MzQuMTUgNDIzLjgzIDkzMi42MCBDNDI0Ljc1IDkzMS42OCA0MzAuNjggOTI0LjA5IDQzNy4wMCA5MTUuNzIgTDQ0OC41MCA5MDAuNTAg",
        "NDU0LjAwIDkwMC41MCBMNDU5LjUwIDkwMC41MCA0NTkuNTAgOTMxLjUwIEw0NTkuNTAgOTYyLjUwIDQ1NC4wMCA5NjIuNTAgTDQ0OC41MCA5NjIu",
        "NTAgNDQ4LjIzIDk0My4xOCBDNDQ4LjAwIDkyNi45OCA0NDcuNzIgOTIzLjkxIDQ0Ni41MiA5MjQuMTggQzQ0NS43MyA5MjQuMzYgNDQwLjkwIDkz",
        "MC4xMiA0MzUuNzkgOTM3LjAwIEM0MjcuMDkgOTQ4LjcwIDQyNi4yNiA5NDkuNTIgNDIyLjgxIDk0OS44MSBDNDE5LjE2IDk1MC4xMSA0MTkuMDMg",
        "OTQ5Ljk5IDQwOS41MCA5MzcuMzEgQzQwNC4yMSA5MzAuMjYgMzk5LjQ3IDkyNC4zNSAzOTguOTYgOTI0LjE3IEMzOTguNDMgOTIzLjk5IDM5Ny45",
        "MyA5MzIuMDEgMzk3Ljc3IDk0My4xNyBMMzk3LjUwIDk2Mi41MCAzOTEuNzQgOTYyLjgwIEMzODcuNjggOTYzLjAxIDM4NS44MyA5NjIuNzEgMzg1",
        "LjQ3IDk2MS43OSBaIE01MDYuMDAgOTYxLjczIEM1MDYuMDAgOTYwLjU2IDUyNS42NCA5MTguMDkgNTMyLjIzIDkwNS4wMCBMNTM0LjUwIDkwMC41",
        "MCA1NDEuNDYgOTAwLjUwIEM1NDcuODggOTAwLjUwIDU0OC41MiA5MDAuNzAgNTQ5LjcxIDkwMy4wMCBDNTUzLjYxIDkxMC41NSA1NzUuOTUgOTU5",
        "LjI1IDU3Ni4yMCA5NjAuNzQgQzU3Ni40NiA5NjIuMjQgNTc1LjU3IDk2Mi41NCA1NzAuMjUgOTYyLjgwIEw1NjMuOTkgOTYzLjEwIDU2MC41NCA5",
        "NTUuNTIgTDU1Ny4wOSA5NDcuOTUgNTQxLjMwIDk0OC4yMiBMNTI1LjUwIDk0OC41MCA1MjIuMDAgOTU1LjUwIEw1MTguNTAgOTYyLjUwIDUxMi4y",
        "NSA5NjIuODAgQzUwNy41MCA5NjMuMDIgNTA2LjAwIDk2Mi43NyA1MDYuMDAgOTYxLjczIFogTTU1MS40MiA5MzcuMTIgQzU1MS43MiA5MzYuNjQg",
        "NTUwLjAwIDkzMS44NyA1NDcuNTkgOTI2LjUzIEM1NDMuMzkgOTE3LjIwIDU0MS41MiA5MTQuMTMgNTQwLjYxIDkxNS4wNyBDNTM5LjI5IDkxNi40",
        "MiA1MzEuMTEgOTM2LjM3IDUzMS41NyA5MzcuMTEgQzUzMi4yOCA5MzguMjYgNTUwLjcxIDkzOC4yOCA1NTEuNDIgOTM3LjEyIFogTTYzNi4wMCA5",
        "NjEuNTcgQzYzMC4wMCA5NTkuOTAgNjIzLjA0IDk1Ni4yNiA2MjIuMzMgOTU0LjQzIEM2MjEuODIgOTUzLjEwIDYyNi41MSA5NDUuMDAgNjI3Ljgw",
        "IDk0NS4wMCBDNjI4LjA5IDk0NS4wMCA2MzAuNDMgOTQ2LjM1IDYzMy4wMCA5NDguMDAgQzY0MS45NiA5NTMuNzUgNjU1LjAyIDk1NC4zOCA2NjEu",
        "MDAgOTQ5LjM1IEM2NjcuODAgOTQzLjYyIDY2My42MiA5MzguNzggNjQ5LjM5IDkzNS45NCBDNjM1LjA1IDkzMy4wOCA2MzAuNTIgOTMxLjM2IDYy",
        "Ny4xMSA5MjcuNDggQzYyMC44OSA5MjAuMzkgNjIyLjU5IDkwOC45MiA2MzAuNjYgOTAzLjYzIEM2MzkuNDAgODk3LjkwIDY1Ni40MyA4OTcuMzkg",
        "NjY3LjgyIDkwMi41MCBDNjc0LjUzIDkwNS41MSA2NzQuNjkgOTA1Ljc2IDY3Mi41NyA5MDkuODcgQzY2OS44NiA5MTUuMTEgNjY4LjcxIDkxNS40",
        "MCA2NjIuODMgOTEyLjM3IEM2NTIuMjkgOTA2Ljk0IDYzNy4wNiA5MDkuMDkgNjM2LjIwIDkxNi4xMyBDNjM1LjY5IDkyMC40MSA2MzkuNjkgOTIy",
        "Ljk1IDY0OS42NCA5MjQuNjUgQzY2Mi4yMiA5MjYuODEgNjY4LjkzIDkyOS4zNiA2NzIuNjkgOTMzLjQxIEM2ODEuNDAgOTQyLjc4IDY3NS45MCA5",
        "NTcuMjggNjYyLjA2IDk2MS4zOSBDNjU1LjY2IDk2My4yOSA2NDIuNTEgOTYzLjM4IDYzNi4wMCA5NjEuNTcgWiBNNzIyLjU1IDk2Mi4wOCBDNzIy",
        "LjA0IDk2MS4yNiA3MjguODEgOTQ2LjI4IDc0NS41MyA5MTEuMjUgTDc1MC45MCA5MDAuMDAgNzU3Ljk4IDkwMC4wMCBDNzY0LjM5IDkwMC4wMCA3",
        "NjUuMTMgOTAwLjIxIDc2NS45MiA5MDIuMjUgQzc2Ni40MCA5MDMuNDkgNzY4LjM3IDkwNy44OCA3NzAuMjggOTEyLjAwIEM3ODkuNDIgOTUzLjE3",
        "IDc5My4wMSA5NjEuMzkgNzkyLjIwIDk2Mi4yMCBDNzkxLjcwIDk2Mi43MCA3ODguNjggOTYyLjk3IDc4NS40OCA5NjIuODAgTDc3OS42NyA5NjIu",
        "NTAgNzc3LjA5IDk1Ni41MCBDNzc1LjY2IDk1My4yMCA3NzQuMTQgOTQ5Ljk0IDc3My42OSA5NDkuMjUgQzc3My4xMCA5NDguMzQgNzY4LjY5IDk0",
        "OC4wMCA3NTcuNDIgOTQ4LjAwIEw3NDEuOTUgOTQ4LjAwIDczOC41MyA5NTUuNTAgTDczNS4xMSA5NjMuMDAgNzI5LjEyIDk2My4wMCBDNzI1Ljgy",
        "IDk2My4wMCA3MjIuODYgOTYyLjU5IDcyMi41NSA5NjIuMDggWiBNNzY3LjQ2IDkzNy4wNyBDNzY4LjI4IDkzNS43NCA3NTguODAgOTE0LjkwIDc1",
        "Ny41NiA5MTUuMzEgQzc1Ni4yNyA5MTUuNzQgNzQ3LjAzIDkzNi4yMiA3NDcuNjYgOTM3LjI1IEM3NDguMzIgOTM4LjM0IDc2Ni43OCA5MzguMTcg",
        "NzY3LjQ2IDkzNy4wNyBaIE04MzkuNDcgOTYxLjc5IEM4MzkuMjAgOTYxLjA3IDgzOS4wOSA5NDYuOTggODM5LjIzIDkzMC40OSBMODM5LjUwIDkw",
        "MC41MCA4NTkuNTAgOTAwLjUwIEM4NzkuNDkgOTAwLjUwIDg3OS41MCA5MDAuNTAgODg0LjE1IDkwMy4yNCBDODg5LjYwIDkwNi40NCA4OTQuMDAg",
        "OTE0LjAzIDg5NC4wMCA5MjAuMjMgQzg5NC4wMCA5MjcuNTcgODg5LjA2IDkzNS40OSA4ODIuODggOTM4LjA1IEM4ODEuMzAgOTM4LjcxIDg4MC4w",
        "MCA5MzkuNjggODgwLjAwIDk0MC4yMSBDODgwLjAwIDk0MC43NSA4ODMuMzQgOTQ1LjgyIDg4Ny40MyA5NTEuNTAgQzg5MS41MSA5NTcuMTcgODk0",
        "LjU5IDk2Mi4wOCA4OTQuMjYgOTYyLjQxIEM4OTMuOTMgOTYyLjczIDg5MC45MCA5NjMuMDAgODg3LjUxIDk2My4wMCBDODgwLjM5IDk2My4wMCA4",
        "ODAuNzMgOTYzLjI4IDg3MS4xMCA5NDkuNzUgTDg2NC44NiA5NDEuMDAgODU5LjU1IDk0MS4wMCBDODU2LjQxIDk0MS4wMCA4NTMuODAgOTQxLjUz",
        "IDg1My4xNiA5NDIuMzAgQzg1Mi41NyA5NDMuMDIgODUxLjk1IDk0Ny44NiA4NTEuNzkgOTUzLjA1IEw4NTEuNTAgOTYyLjUwIDg0NS43NCA5NjIu",
        "ODAgQzg0MS42OCA5NjMuMDEgODM5LjgzIDk2Mi43MSA4MzkuNDcgOTYxLjc5IFogTTg3OC4wOCA5MjcuMjMgQzg4Mi4wMiA5MjIuODIgODgyLjAy",
        "IDkxOC4xOCA4NzguMDggOTEzLjc3IEw4NzUuMTcgOTEwLjUwIDg2My44MyA5MTAuNTAgTDg1Mi41MCA5MTAuNTAgODUyLjIxIDkxOS40MiBDODUx",
        "LjgwIDkzMS45MyA4NTEuMDggOTMxLjI0IDg2NC4wOSA5MzAuODQgQzg3NS4xNyA5MzAuNTAgODc1LjE3IDkzMC41MCA4NzguMDggOTI3LjIzIFoi",
        "Lz48L2c+CiAgPGcgaWQ9ImFjY2VudC1saW5lcyIgZmlsbD0iI2UzNzUwYyI+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBkPSJNOTM3LjA1IDk0",
        "Mi41NiBDOTM2LjM5IDk0MS43NiA5MzUuOTkgOTQwLjA3IDkzNi4xNyA5MzguODEgTDkzNi41MCA5MzYuNTAgMTAwMy41MCA5MzYuNTAgTDEwNzAu",
        "NTAgOTM2LjUwIDEwNzAuNTAgOTQwLjAwIEwxMDcwLjUwIDk0My41MCAxMDA0LjM4IDk0My43NiBDOTQ3LjU3IDk0My45OCA5MzguMDkgOTQzLjgx",
        "IDkzNy4wNSA5NDIuNTYgWiBNMTg5LjAwIDk0Mi4wMCBDMTg1Ljg5IDk0MS41NiAxODUuNTAgOTQxLjE3IDE4NS41MCA5MzguNTAgTDE4NS41MCA5",
        "MzUuNTAgMjU3LjA5IDkzNS4yNCBDMzI4LjAxIDkzNC45OSAzMjguNzAgOTM1LjAxIDMzMC41MiA5MzcuMDIgQzMzNC45OCA5NDEuOTYgMzM1LjA0",
        "IDk0MS45NSAyNjAuOTggOTQyLjI0IEMyMjMuMzEgOTQyLjM4IDE5MC45MyA5NDIuMjcgMTg5LjAwIDk0Mi4wMCBaIi8+PC9nPgo8L2c+Cjwvc3Zn",
        "Pgo=",
    ].join("");
    const FOOTER_LOGO = "data:image/svg+xml;base64," + FOOTER_LOGO_BASE64;
    const FOOTER_LABEL = "Issued via MASAR — developed by Horizon Tech";
    const FOOTER_CONTACT = "Contact";

    function footerCopy(translate) {
        const locale = window.AlmdinaLocale;
        const language = locale && typeof locale.currentLanguage === "function"
            ? locale.currentLanguage()
            : window.frappe?.boot?.lang || "";
        const arabic = /^ar(?:[-_]|$)/i.test(language);
        const label = translate(FOOTER_LABEL);
        const contact = translate(FOOTER_CONTACT);
        return {
            label: arabic && label === FOOTER_LABEL
                ? "صادر عبر نظام مسار — من تطوير Horizon Tech" : label,
            contact: arabic && contact === FOOTER_CONTACT ? "للتواصل" : contact,
        };
    }

    function footerHtml(translate, includeContact = true) {
        const copy = footerCopy(translate);
        const label = esc(copy.label);
        const contact = includeContact
            ? `<span class="footer-contact"><span class="footer-contact-label">${esc(copy.contact)}:</span> <span class="footer-contact-value" dir="ltr">${FOOTER_PHONE}</span></span>`
            : "";
        return `<div class="footer"><img class="developer-signature__logo" src="${FOOTER_LOGO}" alt="MASAR"><div class="footer-copy" dir="auto"><span class="developer-signature__label">${label}</span>${contact}</div></div>`;
    }

    function footerCss() {
        return `
            .footer{position:static;display:flex;direction:ltr;justify-content:space-between;align-items:center;gap:3mm;margin:0;padding:1.2mm 0 2.4mm;border-top:.45pt solid #d3dce8;background:#fff;color:#64748b;font-size:7pt;font-weight:400;line-height:1.35;break-inside:avoid;page-break-inside:avoid}
            .footer-copy{text-align:right;min-width:0;overflow-wrap:anywhere}
            .footer-contact{display:block;color:inherit;font-size:7pt;font-weight:400}
            .footer-contact-value{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
            .developer-signature__logo{height:6mm;width:24mm;object-fit:contain;background:transparent;box-shadow:none}
            .developer-signature__fallback{color:#0d223b;font-size:8pt;font-weight:700}
        `;
    }

    function cssString(value) {
        return '"' + String(value).replace(/[\\'"<>\r\n\f]/g, character =>
            "\\" + character.codePointAt(0).toString(16) + " "
        ) + '"';
    }

    function pageFooterCss(translate, direction) {
        const { label, contact } = footerCopy(translate);
        const line = value => direction === "rtl" ? "\u202B" + value + "\u202C" : value;
        const copy = cssString(
            line(label.replace("Horizon Tech", "\u2066Horizon Tech\u2069")) + "\n"
            + line(contact + ": \u2066" + FOOTER_PHONE + "\u2069")
        );
        return `
            @page{
                @bottom-left{content:url("${FOOTER_LOGO}");width:30%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;text-align:left;vertical-align:middle;-webkit-print-color-adjust:exact;print-color-adjust:exact}
                @bottom-right{content:${copy};width:70%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;vertical-align:middle;white-space:pre-line;direction:${direction};text-align:right;font:400 7pt/1.35 ${PRINT_FONT_STACK};color:#64748b}
            }
            @media print{.footer{display:none}}
        `;
    }

    function headerCss() {
        return `
            .dco-unified-print-header{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(42mm,.62fr);align-items:start;gap:5mm;padding-bottom:1.5mm;margin-bottom:1.6mm;border-bottom:.9pt solid #0062fc}
            .dco-unified-print-brand{min-width:0;text-align:right;line-height:1.25;overflow-wrap:anywhere}
            .dco-unified-print-factory-name{font-size:14pt;font-weight:700;line-height:1.15;color:#0d223b}
            .dco-unified-print-factory-description{margin-top:.55mm;font-size:6.8pt;font-weight:800;line-height:1.35;color:#394550}
            .dco-unified-print-factory-address{margin-top:.42mm;font-size:6.35pt;font-weight:650;line-height:1.35;color:#5d6874}
            .dco-unified-print-factory-contacts{display:flex;flex-wrap:wrap;gap:.4mm 2.3mm;margin-top:.45mm;font-size:6.1pt;font-weight:700;line-height:1.3;color:#4f5a65}
            .dco-unified-print-factory-contacts span{white-space:nowrap}
            .dco-unified-print-document{min-width:0;text-align:left}
            .dco-unified-print-document h1{margin:0;font-size:11pt;font-weight:700;line-height:1.15;letter-spacing:-.05pt;color:#0d223b}
            .dco-unified-print-reference{margin-top:.7mm;font-size:19pt;font-weight:700;line-height:1.05;letter-spacing:.1pt;color:#0062fc;direction:ltr;unicode-bidi:plaintext;overflow-wrap:anywhere}
            .dco-unified-print-date{margin-top:.75mm;font-size:6.7pt;font-weight:750;line-height:1.35;color:#5d6874;direction:ltr;unicode-bidi:plaintext}
            .dco-unified-print-meta{margin-top:.8mm;font-size:6.5pt;font-weight:700;line-height:1.4;color:#5d6874;overflow-wrap:anywhere}
            .dco-unified-print-badge{display:inline-block;margin-top:1.2mm;padding:.8mm 1.6mm;border:.75pt solid #8c1d1d;border-radius:1.6mm;background:#fff0f0;color:#8c1d1d;font-size:6.3pt;font-weight:900;line-height:1.2}
        `;
    }

    function documentDirection() {
        const locale = window.AlmdinaLocale;
        const direction = locale && typeof locale.direction === "function"
            ? String(locale.direction() || "")
            : "";
        return direction === "ltr" ? "ltr" : "rtl";
    }

    function css(mode, shapeCss = "", translate = window.__ || (value => value)) {
        const measurements = mode === "measurements";
        const direction = documentDirection();
        // Native page margin boxes keep content and footer in disjoint regions.
        const pageMargin = measurements ? "6mm 6mm 15mm" : "7mm 7mm 15mm";
        const bodyPadding = "0";
        const bodySize = measurements ? "8.1pt" : "8.5pt";
        const tableSize = measurements ? "7.65pt" : "8.05pt";
        const rowPadding = measurements ? "1.05mm 1.1mm" : "1.35mm 1.3mm";
        const sketchHeight = measurements ? "27mm" : "31mm";
        const sketchWidth = measurements ? "54mm" : "62mm";
        const defaultEdgeMarkColor = (
            window.AlmdinaEdgeDisplay && window.AlmdinaEdgeDisplay.EDGE_BAND_DEFAULT_COLOR
        ) || "#d00000";

        return `
            @page{size:A4 portrait;margin:${pageMargin}}
            *{box-sizing:border-box}
            html,body{margin:0;padding:0;background:#fff;color:#0d223b;direction:${direction};font-family:${PRINT_FONT_STACK}}
            body{padding:${bodyPadding};font-size:${bodySize};line-height:1.28;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
            ${fontCss()}
            ${headerCss()}
            .info{display:grid;gap:1.2mm;margin:0 0 2.2mm}
            .shared-info{grid-template-columns:repeat(4,minmax(0,1fr));gap:0;border:.55pt solid #d3dce8;border-radius:1.3mm;background:#f2f5f9;overflow:hidden}
            .financial-info{grid-template-columns:repeat(4,minmax(0,1fr));margin-top:1.2mm}
            .info>div{min-width:0;padding:1.05mm 1.5mm;border:.55pt solid #e4e8ee;border-radius:1.5mm;background:#f4f6f8;line-height:1.25;overflow-wrap:anywhere}
            .shared-info>div{display:grid;align-content:center;gap:.45mm;min-width:0;padding:1.1mm 1.5mm;border:0;border-radius:0;background:transparent;text-align:start}
            .shared-info>div+div{border-inline-start:.55pt solid #d3dce8}
            .info b{display:block;margin-bottom:.55mm;color:#64748b;font-size:6.5pt;font-weight:600}
            .shared-info-line,.shared-info-phone,.shared-info-detail{display:block;min-width:0;color:#3d434b;font-size:7pt;font-weight:400;line-height:1.3;overflow-wrap:anywhere}
            .shared-info-detail-label,.shared-info-phone-label{color:#64748b;font-size:6.5pt;font-weight:400}
            .shared-info-detail-value,.shared-info-phone-value{font-weight:600;color:#0d223b}
            .shared-info>div>:first-child .shared-info-detail-value{font-size:8pt;font-weight:700}
            .shared-info-phone-value,.shared-info-metric,.shared-info-size-values{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
            .shared-info-size-values{white-space:nowrap;font-weight:600;color:#0d223b}
            .shared-info-detail-sep,.shared-info-detail-unit{white-space:nowrap}
            .title{margin:${measurements ? "1.4mm" : "1.8mm"} 0 1mm;padding-inline-start:1.6mm;border-inline-start:1.6pt solid #0062fc;font-size:10pt;font-weight:700;color:#0d223b}
            .table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border:0;border-radius:0;overflow:visible}
            .table thead{display:table-header-group}
            .table th,.table td{padding:${rowPadding};text-align:center;vertical-align:middle;border-inline-start:.55pt solid #d3dce8;border-bottom:.55pt solid #d3dce8;line-height:1.2}
            .table th:last-child,.table td:last-child{border-inline-end:.55pt solid #d3dce8}
            .table thead th{border-top:.55pt solid #d3dce8}
            .table th{background:#0d223b;color:#fff;font-size:${measurements ? "7.15pt" : "7.45pt"};font-weight:900;white-space:nowrap}
            .table tr{break-inside:avoid;page-break-inside:avoid}
            .right{text-align:right!important;white-space:normal}
            .measurements{font-size:${tableSize}}
            .table tbody tr:nth-child(even){background:#f2f5f9}
            .measurements th:nth-child(1),.measurements td:nth-child(1){width:4%}
            .measurements th:nth-child(2),.measurements td:nth-child(2){width:8%}
            .measurements th:nth-child(3),.measurements td:nth-child(3),.measurements th:nth-child(4),.measurements td:nth-child(4){width:9%}
            .measurements th:nth-child(5),.measurements td:nth-child(5){width:6%}
            .measurements th:nth-child(6),.measurements td:nth-child(6){width:36%}
            .measurements th:nth-child(7),.measurements td:nth-child(7){width:28%}
            .dimension{display:inline-flex;min-width:12mm;flex-direction:column;align-items:center;gap:.35mm;line-height:1}
            .dimension b{font-size:${measurements ? "9pt" : "9.35pt"};font-weight:900}
            .dimension-lines{display:flex;min-height:1.7mm;flex-direction:column;align-items:center;gap:.35mm}
            .dimension-edge-line{display:block;width:9mm;height:.55pt;border-radius:999px;background:${defaultEdgeMarkColor};-webkit-print-color-adjust:exact;print-color-adjust:exact}
            .dimension-edge-line.is-custom-edge{background:#2563eb}
            .dimension-lines-0{visibility:hidden}
            .custom-edge-empty{display:block;min-height:2mm}
            .custom-edge-summary{display:grid;gap:.8mm}
            .custom-edge-line{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr) auto;align-items:center;gap:1mm;padding:.8mm 1.1mm;border:.7pt solid #d7b54b;border-radius:1.6mm;background:#fff8df;text-align:right}
            .custom-edge-line span{font-size:${measurements ? "6.65pt" : "6.95pt"};font-weight:800;color:#4c5258}
            .custom-edge-line b{font-size:${measurements ? "7.15pt" : "7.45pt"};font-weight:900;overflow-wrap:anywhere}
            .custom-edge-line em{padding:.25mm 1mm;border:.65pt solid currentColor;border-radius:999px;color:#805b00;font-size:${measurements ? "5.9pt" : "6.15pt"};font-style:normal;font-weight:900;white-space:nowrap}
            .notes-cell{font-size:${measurements ? "7.35pt" : "7.65pt"};line-height:1.35}
            .row-with-drawing td{padding-top:1.6mm;padding-bottom:1.6mm}
            .invoice{font-size:8.05pt;break-inside:avoid;page-break-inside:avoid}
            .invoice th,.invoice td{padding:1.4mm 1.5mm}
            .invoice th:nth-child(1),.invoice td:nth-child(1){width:5%}
            .invoice th:nth-child(2),.invoice td:nth-child(2){width:47%}
            .invoice th:nth-child(3),.invoice td:nth-child(3){width:11%}
            .invoice th:nth-child(4),.invoice td:nth-child(4){width:10%}
            .invoice th:nth-child(5),.invoice td:nth-child(5),.invoice th:nth-child(6),.invoice td:nth-child(6){width:13.5%}
            .invoice-description{line-height:1.32}
            .line-note{display:block;margin-top:.65mm;color:#66717c;font-size:6.8pt;font-weight:500;line-height:1.3}
            .total{display:flex;direction:rtl;justify-content:space-between;align-items:center;width:52%;margin:2.4mm auto 0 0;padding:2mm 2.5mm;border:0;border-radius:1.2mm;background:#0d223b;color:#fff;font-size:10pt;font-weight:700}
            .total span:last-child{font-size:18pt;direction:ltr;unicode-bidi:isolate}
            .order-note{margin-top:2.2mm;padding:1.7mm 2mm;border:.7pt solid #b9c0c7;border-radius:1.8mm;font-size:7.5pt;line-height:1.4}
            ${footerCss()}
            .footer{margin-top:3mm}
            ${typeof window.CSSMarginRule === "function" ? pageFooterCss(translate, direction) : ""}
            .factory-print-terms{margin-top:2.2mm;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;break-inside:auto;page-break-inside:auto}
            .factory-print-terms-body{color:#172033;font-size:8pt;line-height:1.45;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
            .factory-print-terms-body p{margin:0 0 1mm}
            .factory-print-terms-body p:last-child{margin-bottom:0}
            .factory-print-terms-body h1,.factory-print-terms-body h2,.factory-print-terms-body h3,.factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{margin:1mm 0 .4mm;color:inherit;font-weight:800;line-height:1.3}
            .factory-print-terms-body h1{font-size:14pt}
            .factory-print-terms-body h2{font-size:12pt}
            .factory-print-terms-body h3{font-size:11pt}
            .factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{font-size:10pt}
            .factory-print-terms-body ol,.factory-print-terms-body ul{margin:.4mm 0 1mm;padding-inline-start:5mm}
            .factory-print-terms-body li{margin:0 0 .4mm}
            .factory-print-terms-body strong,.factory-print-terms-body b{font-weight:800}
            .factory-print-terms-body em,.factory-print-terms-body i{font-style:italic}
            .factory-print-terms-body u{text-decoration:underline}
            .factory-print-terms-body s,.factory-print-terms-body strike,.factory-print-terms-body del{text-decoration:line-through}
            .factory-print-terms-body a{color:inherit;text-decoration:underline}
            .factory-print-terms-body table{width:100%;border-collapse:collapse;margin:1mm 0}
            .factory-print-terms-body th,.factory-print-terms-body td{border:.4pt solid #d5dbe1;padding:.6mm 1mm;vertical-align:top}
            ${shapeCss}
            .dco-piece-notes{gap:1.1mm}
            .dco-piece-notes-text{font-size:${measurements ? "7.6pt" : "7.9pt"};font-weight:650;line-height:1.4}
            .dco-piece-sketch{padding:1mm 1.2mm .7mm;border:.7pt solid #aeb7bf;border-radius:1.8mm;background:#fff}
            .dco-piece-sketch>svg{width:100%;height:${sketchHeight};max-width:${sketchWidth};margin:0 auto;overflow:visible}
            .dco-piece-sketch figcaption{margin-top:.5mm;color:#5e6974;font-size:6.7pt;font-weight:800;line-height:1.2}
            @media print{a{color:inherit;text-decoration:none}}
        `;
    }

    window.AlmdinaOrderDocumentPrintTheme = Object.freeze({
        css,
        headerCss,
        headerHtml,
        fontCss,
        fontStack: PRINT_FONT_STACK,
        svgFontFamily: PRINT_SVG_FONT_FAMILY,
        whenDocumentFontsReady,
        footerHtml,
        footerCss,
    });
})();