"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const uxSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"),
    "utf8"
);
const operationalCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_operational_files.css"),
    "utf8"
);
const planCss = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js"),
    "utf8"
);

const start = uxSource.indexOf("const OPERATIONAL_BOARD_GAP_PX = 8;");
const end = uxSource.indexOf("function approvedBoardCount");
assert.ok(start > 0 && end > start);
const layoutApi = new Function(
    "window",
    `${uxSource.slice(start, end)}\nreturn { operationalPhoneGallery, operationalBoardColumns, layoutOperationalGallery };`
);

function withWindow(width, device, run) {
    const previous = global.window;
    global.window = {
        innerWidth: width,
        innerHeight: 800,
        AlmdinaResponsiveDevice: device,
    };
    try {
        return run(global.window);
    } finally {
        if (previous === undefined) delete global.window;
        else global.window = previous;
    }
}

function boardCard(index) {
    const style = {
        width: "280px",
        height: "560px",
        props: {},
        setProperty(name, value) { this.props[name] = value; },
        removeProperty(name) { delete this.props[name]; },
    };
    return {
        className: "dco-sheet-card",
        dataset: { sheet: String(index) },
        style: {},
        querySelector(selector) {
            return selector === ":scope > .dco-sheet-board" ? { style } : null;
        },
        boardStyle: style,
    };
}

function surfaceFor(count, clientWidth) {
    const cards = Array.from({ length: count }, (_, index) => boardCard(index + 1));
    const gallery = {
        clientWidth,
        querySelectorAll() { return cards; },
    };
    return {
        clientWidth,
        dataset: {},
        querySelector(selector) {
            return selector === ":scope > .dco-board-gallery" ? gallery : null;
        },
        cards,
    };
}

const phoneWidths = [320, 360, 375, 390, 414];
for (const width of phoneWidths) {
    withWindow(width, null, () => {
        const api = layoutApi(global.window);
        assert.equal(api.operationalPhoneGallery(), true, String(width));
        assert.equal(api.operationalBoardColumns(width), 2, String(width));
        for (const count of [1, 2, 3, 4, 5]) {
            const surface = surfaceFor(count, width);
            api.layoutOperationalGallery(surface);
            assert.equal(surface.dataset.boardColumns, "2");
            assert.equal(surface.dataset.phoneGallery, "1");
            assert.equal(surface.cards.length, count);
            surface.cards.forEach((card) => {
                assert.equal(card.style.gridColumn, undefined);
                assert.equal(card.boardStyle.props["--dco-board-aspect"], "0.5 / 1");
            });
        }
    });
}

withWindow(1440, { isPhoneDevice: () => false }, () => {
    const api = layoutApi(global.window);
    assert.equal(api.operationalPhoneGallery(), false);
    assert.equal(api.operationalBoardColumns(1400), 4);
    assert.equal(api.operationalBoardColumns(900), 3);
    assert.equal(api.operationalBoardColumns(600), 2);
    assert.equal(api.operationalBoardColumns(400), 1);
    const surface = surfaceFor(3, 1400);
    api.layoutOperationalGallery(surface);
    assert.equal(surface.dataset.boardColumns, "4");
    assert.equal(surface.dataset.phoneGallery, undefined);
});

withWindow(390, { isPhoneDevice: () => true }, () => {
    const api = layoutApi(global.window);
    assert.equal(api.operationalBoardColumns(390), 2);
});

assert.match(operationalCss, /\.dco-operational-files\[data-phone-gallery="1"\] \.dco-board-gallery \{[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*gap: 6px;/);
assert.match(planCss, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[\s\S]*gap:6px !important;/);
assert.match(operationalCss, /aspect-ratio: var\(--dco-board-aspect, 1 \/ 2\) !important;/);
assert.match(operationalCss, /\.dco-operational-files\[data-board-columns="2"\] \.dco-board-gallery/);
assert.match(operationalCss, /\.dco-operational-files\[data-board-columns="3"\] \.dco-board-gallery/);
assert.match(operationalCss, /\.dco-operational-files\[data-board-columns="4"\] \.dco-board-gallery/);
assert.doesNotMatch(operationalCss, /dco-sheet-card:last-child[\s\S]{0,80}grid-column/);
const footerCss = fs.readFileSync(
    path.join(root, "public/css/door_cutting_order_form_tab_layout.css"),
    "utf8"
);
const phoneTrack = operationalCss.split("@media (max-width: 600px)")[1].split("@media")[0];
assert.match(footerCss, /\.dco-operator-form \.form-footer \{[\s\S]*padding-inline: 16px;/);
assert.match(phoneTrack, /\.form-section:has\(\[data-fieldname="operational_files_html"\]\) \{[\s\S]*padding-inline: 16px;/);
assert.match(phoneTrack, /padding-inline: 0 !important;/);
assert.match(phoneTrack, /\.form-column/);
assert.match(phoneTrack, /\.dco-operational-files/);
assert.doesNotMatch(phoneTrack, /100vw/);
assert.match(operationalCss, /padding: 0 var\(--dco-tab-card-inset-inline, 44px\) 8px !important;/);
assert.doesNotMatch(operationalCss, /padding-inline: 14px !important;/);
assert.match(uxSource, /data-sheet-no=/);
assert.match(uxSource, /Open sheet settings/);
