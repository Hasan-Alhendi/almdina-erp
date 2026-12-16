"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const layoutPath = path.resolve(
    __dirname,
    "../../public/js/door_cutting_order/costing/door_cutting_order_cost_page_layout_ux.js"
);
const layoutSource = fs.readFileSync(layoutPath, "utf8");

function findChrome() {
    if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
        return process.env.CHROME_PATH;
    }
    const cache = path.join(os.homedir(), ".cache", "puppeteer", "chrome");
    if (!fs.existsSync(cache)) return "";
    const versions = fs.readdirSync(cache).filter(name => name.startsWith("linux-")).sort();
    for (const version of versions.reverse()) {
        const candidate = path.join(cache, version, "chrome-linux64", "chrome");
        if (fs.existsSync(candidate)) return candidate;
    }
    return "";
}

function layoutCss() {
    const marker = "style.textContent = `";
    const start = layoutSource.indexOf(marker);
    assert.ok(start >= 0, "invoice layout stylesheet must be injected from the cost layout module");
    const end = layoutSource.indexOf("`;", start);
    return layoutSource
        .slice(start + marker.length, end)
        .replaceAll("${INTERNAL_REPORT_CLASS}", "dco-secure-print-internal-cost-report");
}

function pageHtml(css) {
    return `<!doctype html>
<html><head><meta charset="utf-8"><style>
:root,[data-theme="light"]{
  --alm-action:#172033;--alm-on-action:#ffffff;--alm-primary:#172033;--alm-on-primary:#ffffff;
  --alm-card:#ffffff;--alm-card-border:#e4e8ee;--alm-control-border:#d0d5dd;--text-color:#1f272e;--control-bg:#ffffff;
}
[data-theme="dark"]{
  --alm-action:#dbe4f0;--alm-on-action:#101828;--alm-primary:#172033;--alm-on-primary:#ffffff;
  --alm-canvas:#171717;--alm-card:#1c1c1c;--alm-card-border:#303030;--alm-control-surface:#262626;
  --alm-control-border:#303030;--alm-nav-hover:#2a2a2a;--alm-nav-border:#303030;--text-color:#e5e5e5;--control-bg:#262626;
}
.almdina-ui{--alm-secondary-bg:var(--control-bg,#ffffff);--alm-secondary-border:var(--alm-control-border,#dfe3e8);--alm-secondary-text:var(--text-color,#1f272e)}
.almdina-ui .btn.alm-btn-primary{border:1px solid var(--alm-action);background:var(--alm-action);color:var(--alm-on-action)}
.almdina-ui .btn.alm-btn-primary:disabled{opacity:.55;box-shadow:none}
.almdina-ui .btn.alm-btn-secondary{border:1px solid var(--alm-secondary-border);background:var(--alm-secondary-bg);color:var(--alm-secondary-text)}
.dco-cost-actions .btn,.dco-cost-actions .alm-btn-primary{border-radius:999px;background:var(--alm-primary,#172033);color:var(--alm-on-primary,#fff);border-color:var(--alm-primary,#172033)}
.btn[disabled]{opacity:.65}
.dco-operator-form .page-head .page-actions .dco-whatsapp-send-measurements{color:#167a42;background:#e8f6ed;border-color:color-mix(in srgb,#167a42 24%,#e8f6ed)}
.dco-operator-form .page-head .page-actions .dco-whatsapp-send-measurements:disabled{color:color-mix(in srgb,#167a42 55%,#98a2b3);background:color-mix(in srgb,#e8f6ed 70%,var(--alm-card,#fff));border-color:color-mix(in srgb,#167a42 14%,var(--alm-card-border,#e4e8ee));opacity:.72}
[data-theme="dark"] .dco-operator-form .page-head .page-actions .dco-whatsapp-send-measurements{color:#4ade80;background:rgba(22,122,66,.18);border-color:rgba(74,222,128,.28)}
</style><style id="layout">${css}</style></head><body>
<main id="themes"></main>
<script>
function theme(name){
  return '<section data-theme="'+name+'">'
    + '<div class="dco-operator-form"><div class="page-head"><div class="page-actions">'
    + '<button class="btn dco-whatsapp-send-measurements" id="'+name+'-header">WhatsApp</button>'
    + '<button class="btn dco-whatsapp-send-measurements" id="'+name+'-header-disabled" disabled>WhatsApp</button>'
    + '</div></div></div>'
    + '<div class="dco-cost-actions dco-cost-invoice-actions almdina-ui" id="'+name+'-actions">'
    + '<button class="btn alm-btn-primary btn-sm dco-secure-print-customer-invoice dco-page-action-with-icon" id="'+name+'-print"><span class="dco-page-action-icon" data-dco-action-icon="printer"><svg class="icon"><path d="M0 0"></path></svg></span><span class="dco-page-action-label" data-dco-action-label>Print</span></button>'
    + '<button class="btn alm-btn-primary btn-sm dco-secure-print-customer-invoice" id="'+name+'-print-disabled" disabled><span class="dco-page-action-icon" data-dco-action-icon="printer"><svg class="icon"><path d="M0 0"></path></svg></span><span class="dco-page-action-label" data-dco-action-label>Print</span></button>'
    + '<button class="btn alm-btn-secondary btn-sm dco-whatsapp-send-invoice dco-page-action-with-icon" id="'+name+'-share"><span class="dco-page-action-icon" data-dco-action-icon="whatsapp"><svg><path d="M0 0"></path></svg></span><span class="dco-page-action-label" data-dco-action-label>Share</span></button>'
    + '<button class="btn alm-btn-secondary btn-sm dco-whatsapp-send-invoice" id="'+name+'-share-disabled" disabled><span class="dco-page-action-icon" data-dco-action-icon="whatsapp"><svg><path d="M0 0"></path></svg></span><span class="dco-page-action-label" data-dco-action-label>Share</span></button>'
    + '</div>'
    + '<div class="almdina-ui"><button class="btn alm-btn-primary" id="'+name+'-other">Other</button></div>'
    + '</section>';
}
document.getElementById("themes").innerHTML = theme("light") + theme("dark");
const redraw = document.getElementById("light-print").cloneNode(true);
redraw.id = "light-print-redraw";
document.getElementById("light-actions").append(redraw);
function read(id){
  const el = document.getElementById(id);
  const style = getComputedStyle(el);
  const icon = el.querySelector("svg");
  const iconStyle = icon ? getComputedStyle(icon) : null;
  const label = el.querySelector(".dco-page-action-label");
  const labelStyle = label ? getComputedStyle(label) : null;
  return {
    backgroundColor: style.backgroundColor,
    color: style.color,
    borderColor: style.borderTopColor,
    opacity: style.opacity,
    fill: iconStyle && iconStyle.fill,
    stroke: iconStyle && iconStyle.stroke,
    iconColor: iconStyle && iconStyle.color,
    labelColor: labelStyle && labelStyle.color,
    labelFill: labelStyle && labelStyle.webkitTextFillColor,
    inlineBackground: el.style.backgroundColor,
    label: label ? label.textContent : ""
  };
}
const ids = ["light-print","light-print-disabled","light-print-redraw","light-share","light-share-disabled","light-header","light-header-disabled","light-other","dark-print","dark-print-disabled","dark-share","dark-share-disabled","dark-header","dark-header-disabled","dark-other"];
const result = {};
ids.forEach(id => { result[id] = read(id); });
document.body.innerHTML = "<pre id=result>" + JSON.stringify(result) + "</pre>";
</script></body></html>`;
}

const chrome = findChrome();
assert.ok(chrome, "A headless Chrome binary is required to measure computed invoice-button styles");
const htmlPath = path.join(os.tmpdir(), "invoice-action-button-computed-style.html");
fs.writeFileSync(htmlPath, pageHtml(layoutCss()));
const run = spawnSync(chrome, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--virtual-time-budget=2000",
    "--dump-dom",
    htmlPath,
], { encoding: "utf8" });
assert.equal(run.status, 0, run.stderr || "headless Chrome failed");
const match = String(run.stdout || "").match(/<pre id="result">([\s\S]*?)<\/pre>/);
assert.ok(match, "computed style payload was not rendered");
const styles = JSON.parse(match[1].replaceAll("&quot;", "\""));

function samePaint(left, right) {
    assert.equal(left.backgroundColor, right.backgroundColor);
    assert.equal(left.color, right.color);
    assert.equal(left.borderColor, right.borderColor);
}

for (const theme of ["light", "dark"]) {
    const print = styles[`${theme}-print`];
    assert.equal(print.backgroundColor, theme === "dark" ? "rgb(38, 38, 38)" : "rgb(0, 0, 0)");
    assert.equal(print.color, "rgb(255, 255, 255)");
    assert.equal(print.borderColor, theme === "dark" ? "rgb(48, 48, 48)" : "rgb(0, 0, 0)");
    assert.equal(print.opacity, "1");
    assert.equal(print.labelColor, "rgb(255, 255, 255)");
    assert.equal(print.labelFill, "rgb(255, 255, 255)");
    assert.equal(print.iconColor, "rgb(255, 255, 255)");
    assert.equal(print.stroke, "rgb(255, 255, 255)");
    assert.equal(print.fill, "none");
    assert.equal(print.inlineBackground, "");

    const disabled = styles[`${theme}-print-disabled`];
    assert.equal(disabled.backgroundColor, theme === "dark" ? "rgb(23, 23, 23)" : "rgb(38, 38, 38)");
    assert.equal(disabled.color, "rgb(255, 255, 255)");
    assert.equal(disabled.borderColor, theme === "dark" ? "rgb(48, 48, 48)" : "rgb(58, 58, 58)");
    assert.equal(disabled.opacity, "1");
    assert.equal(disabled.labelColor, "rgb(255, 255, 255)");
    assert.equal(disabled.stroke, "rgb(255, 255, 255)");
    assert.notEqual(disabled.backgroundColor, styles[`${theme}-other`].backgroundColor);

    const share = styles[`${theme}-share`];
    samePaint(share, styles[`${theme}-header`]);
    samePaint(styles[`${theme}-share-disabled`], styles[`${theme}-header-disabled`]);
    assert.equal(share.opacity, "1");
    assert.equal(share.labelColor, share.color);
    assert.equal(share.labelFill, share.color);
    assert.equal(share.iconColor, share.color);
    assert.equal(share.fill, share.color);
    assert.equal(styles[`${theme}-share-disabled`].labelColor, styles[`${theme}-share-disabled`].color);
    assert.equal(styles[`${theme}-share-disabled`].fill, styles[`${theme}-share-disabled`].color);
    assert.equal(share.inlineBackground, "");
}

assert.deepEqual(styles["light-print"], styles["light-print-redraw"]);
assert.equal(styles["light-other"].backgroundColor, "rgb(23, 32, 51)");
assert.equal(styles["dark-other"].backgroundColor, "rgb(219, 228, 240)");
assert.equal(styles["light-share"].backgroundColor, "rgb(232, 246, 237)");
assert.equal(styles["light-share"].color, "rgb(22, 122, 66)");
assert.equal(styles["dark-share"].backgroundColor, "rgba(22, 122, 66, 0.18)");
assert.equal(styles["dark-share"].color, "rgb(74, 222, 128)");
assert.equal(styles["light-print"].label, "Print");
assert.equal(styles["light-share"].label, "Share");
const toolbarSource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/costing/door_cutting_order_customer_invoice_toolbar_ux.js"),
    "utf8"
);
assert.match(toolbarSource, /presentAction\(button, "printer", PRINT_LABEL\)/);
assert.match(toolbarSource, /presentAction\(button, "whatsapp", SHARE_LABEL\)/);
assert.match(layoutSource, /data-dco-action-icon="whatsapp"/);
assert.doesNotMatch(layoutSource, /\.almdina-ui \.dco-cost-invoice-actions/);

console.log("invoice action computed styles passed");
