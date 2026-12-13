"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js"),
    "utf8"
);
const dark = source.slice(source.indexOf("/* Dark corner editor"), source.indexOf("document.head.appendChild(style)"));
const light = source.slice(source.indexOf("style.textContent"), source.indexOf("/* Dark corner editor"));

assert.equal(light.includes("background:linear-gradient(150deg,#f8fbff,#edf5fb)"), true);
assert.equal(light.includes("background:#fff"), true);
assert.equal(source.includes('fill="#dff1fb"'), true);
assert.equal(source.includes('fill="#fff1d1"'), true);
assert.equal(source.includes('stroke="#172033"'), true);
assert.equal(source.includes('stroke="#94a3b8"'), true);
assert.equal(source.includes('const color = options.color || "#d00000"'), true);
assert.equal(source.includes('const customColor = options.customColor || "#2563eb"'), true);

assert.equal(dark.includes('[data-theme="dark"]'), true);
assert.equal(dark.includes(":not(:has([data-liner-editor]))"), true);
assert.equal(dark.includes("var(--alm-canvas,#171717)"), true);
assert.equal(dark.includes("var(--alm-nav-dock,#1c1c1c)"), true);
assert.equal(dark.includes("fill:var(--dco-door-fill-shaped,#c9a35a)"), true);
assert.equal(dark.includes("var(--dco-dispatch-fill,color-mix(in srgb,var(--alm-accent,#2563eb) 18%,var(--alm-nav-dock,#1c1c1c)))"), true);
assert.equal(dark.includes("background:#b42318"), true);
assert.equal(dark.includes(".dco-corner-grid-line"), true);
assert.equal(dark.includes(".dco-corner-reservation"), true);
assert.equal(dark.includes(".dco-corner-input-shell:has(input:disabled)"), true);
assert.equal(dark.includes('"#d00000"'), false);
assert.equal(dark.includes('stroke="#2563eb"'), false);
assert.equal(dark.includes("#dff1fb"), false);
assert.equal(dark.includes("#fff1d1"), false);

assert.equal(source.includes('class="dco-corner-piece-shape"'), true);
assert.equal(source.includes('class="dco-corner-position-shape"'), true);
assert.equal(source.includes('class="dco-corner-grid-line"'), true);
assert.equal(source.includes('class="dco-corner-reservation"'), true);
assert.equal(source.includes("L_TYPE = \"L-Shaped Corner\""), true);
assert.equal(source.includes("CLIPPED_TYPE = \"Clipped Corner\""), true);
assert.equal(source.includes("points(sample, frame.width, frame.height)"), true);

console.log("corner editor dark theme contract passed");
