"use strict";

/**
 * Behavioral contract: Light desk rail stays brand navy. Dark sidebar and
 * dock use neutral nav tokens, with the accent blue kept for selected rows
 * and on-primary ink kept readable.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const THEME = fs.readFileSync(path.join(ROOT, "public/css/almdina_desk_theme.css"), "utf8");
const SIDEBAR = fs.readFileSync(path.join(ROOT, "public/css/almdina_desk_sidebar.css"), "utf8");
const ASSETS = fs.readFileSync(path.join(ROOT, "frontend_assets.py"), "utf8");

// Optional live check against the local Frappe 16.60 checkout when present.
const FRAPPE_SIDEBAR = path.resolve(
    ROOT,
    "../../../frappe/frappe/public/scss/desk/sidebar.scss"
);
if (fs.existsSync(FRAPPE_SIDEBAR)) {
    const frappeSidebar = fs.readFileSync(FRAPPE_SIDEBAR, "utf8");
    assert.match(
        frappeSidebar,
        /--desk-sidebar-bg:\s*var\(--surface-sidebar\)/,
        "Frappe 16.60 still owns --desk-sidebar-bg from --surface-sidebar"
    );
    assert.match(
        frappeSidebar,
        /background:\s*var\(--desk-sidebar-bg\)/,
        "Frappe paints .body-sidebar with --desk-sidebar-bg"
    );
}

function blockFor(selectorPrefix) {
    const marker = `${selectorPrefix} {`;
    const start = THEME.indexOf(marker);
    assert.ok(start >= 0, `missing block ${selectorPrefix}`);
    const end = THEME.indexOf("\n}", start);
    assert.ok(end > start, `unclosed block ${selectorPrefix}`);
    return THEME.slice(start, end + 2);
}

const light = blockFor(":root,\n[data-theme=\"light\"]");
const dark = blockFor("[data-theme=\"dark\"]");
const TOKENS = fs.readFileSync(path.join(ROOT, "public/css/almdina_design_tokens.css"), "utf8");

assert.match(light, /--desk-sidebar-bg:\s*var\(--alm-primary\)/, "light maps desk sidebar bg to brand navy");
assert.doesNotMatch(light, /--dock-bg:/, "light keeps Frappe's dock-to-sidebar bridge");
assert.match(light, /--dock-ink-active:\s*var\(--alm-on-primary/, "light maps dock active ink");
assert.match(light, /--sidebar-hover-color:\s*color-mix\(in srgb, var\(--alm-on-primary\) 12%, var\(--alm-primary\)\)/);
assert.match(light, /--sidebar-active-color:\s*var\(--alm-accent/);
assert.doesNotMatch(light, /--alm-nav-/);

assert.match(dark, /--desk-sidebar-bg:\s*var\(--alm-nav-sidebar\)/, "dark sidebar uses the neutral nav token");
assert.match(dark, /--dock-bg:\s*var\(--alm-nav-dock\)/, "dark dock is split from the sidebar");
assert.doesNotMatch(dark, /--desk-sidebar-bg:\s*var\(--alm-primary\)/);
assert.match(dark, /--dock-ink-active:\s*var\(--alm-on-primary/, "dark maps dock active ink");
assert.match(dark, /--sidebar-hover-color:\s*var\(--alm-nav-hover\)/);
assert.doesNotMatch(dark, /color-mix\(in srgb, var\(--alm-on-primary\) 12%, var\(--alm-primary\)\)/);
assert.match(dark, /--sidebar-active-color:\s*var\(--alm-accent/);
assert.match(dark, /--bg-color:\s*var\(--alm-canvas\)/);
assert.match(dark, /--surface-base:\s*var\(--alm-card\)/);
assert.doesNotMatch(dark, /--navbar-bg:/);

const darkBoard = TOKENS.indexOf("/* Dark surface board");
const lightBoard = TOKENS.indexOf("/* Light surface board");
assert.ok(darkBoard > lightBoard, "dark surface board follows the light board");
const darkTokens = TOKENS.slice(darkBoard);
const lightTokens = TOKENS.slice(lightBoard, darkBoard);
for (const [name, hex] of [
    ["--alm-nav-dock", "#1c1c1c"],
    ["--alm-nav-border", "#303030"],
    ["--alm-nav-hover", "#2a2a2a"],
]) {
    assert.match(darkTokens, new RegExp(`${name}:\\s*${hex}`));
    assert.doesNotMatch(lightTokens, new RegExp(`${name}:`));
}
assert.match(darkTokens, /--alm-nav-sidebar:\s*var\(--alm-nav-dock\)/);
assert.doesNotMatch(darkTokens, /--alm-nav-sidebar:\s*#202020/);
assert.match(darkTokens, /--alm-card:\s*var\(--alm-nav-dock\)/);
assert.match(darkTokens, /--alm-control-surface:\s*#262626/);
assert.match(darkTokens, /--alm-surface-muted:\s*#202020/);
assert.match(darkTokens, /--alm-section-bar:\s*var\(--alm-surface-muted\)/);
assert.match(darkTokens, /--alm-canvas:\s*#171717/);
assert.match(lightTokens, /--alm-canvas:\s*#eef1f6/);
assert.match(TOKENS, /--alm-primary:\s*#172033/);
assert.match(TOKENS, /--alm-accent:\s*#2563eb/);

const navBorder = THEME.match(
    /\[data-theme="dark"\] \.body-sidebar,\s*\[data-theme="dark"\] body\.dock-pinned \.dock \{\s*border-color:\s*var\(--alm-nav-border\);\s*\}/
);
assert.ok(navBorder, "dark chrome separators use --alm-nav-border");
assert.doesNotMatch(navBorder[0], /!important/);
assert.doesNotMatch(THEME, /\[data-theme="light"\] \.body-sidebar/);

assert.match(
    THEME,
    /\.body-sidebar[\s\S]*color:\s*var\(--alm-on-primary/,
    "sidebar text remains on-primary white"
);
assert.match(
    SIDEBAR,
    /\.shell-header/,
    "collapsed polish covers Frappe 16.60 shell-header"
);
assert.match(SIDEBAR, /\.standard-sidebar-item:not\(\.active-sidebar\):has\(a:not\(\.section-break\)\):hover\s*\{\s*background-color:\s*var\(--sidebar-hover-color\)/);
assert.match(SIDEBAR, /\.body-sidebar \.active-sidebar,[\s\S]*background-color:\s*var\(--sidebar-active-color\)/);
assert.match(SIDEBAR, /\.dock \.dock-item:hover,[\s\S]*background-color:\s*var\(--sidebar-hover-color\)/);
assert.match(SIDEBAR, /\.dock \.dock-item.active,[\s\S]*background-color:\s*var\(--sidebar-active-color\)/);
assert.match(
    SIDEBAR,
    /\[data-theme="dark"\] body\.almdina-shared-shell \.body-sidebar-container:not\(\.expanded\) \.body-sidebar \.sidebar-user-button:hover[\s\S]*background-color:\s*var\(--sidebar-hover-color\)/
);
assert.match(SIDEBAR, /\.item-anchor:not\(\.section-break\):hover,[\s\S]*color:\s*var\(--alm-on-primary/);

function contrastOnWhite(hex) {
    const channels = hex.match(/[\da-f]{2}/gi).map(value => parseInt(value, 16) / 255);
    const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    return 1.05 / (luminance + 0.05);
}
assert.ok(contrastOnWhite("2563eb") >= 4.5, "active blue remains legible with white labels");
assert.ok(contrastOnWhite("202020") >= 4.5, "white labels stay readable on the dark sidebar");
assert.ok(contrastOnWhite("1c1c1c") >= 4.5, "white icons stay readable on the dark dock");
assert.ok(contrastOnWhite("2a2a2a") >= 4.5, "white labels stay readable on dark hover");
assert.match(
    ASSETS,
    /almdina_desk_theme\.css\?v=4/,
    "theme cache-buster bumped so browsers load the bridge"
);
assert.match(
    ASSETS,
    /almdina_desk_sidebar\.css\?v=4/,
    "sidebar CSS cache-buster bumped"
);

console.log("desk sidebar token bridge tests passed");
