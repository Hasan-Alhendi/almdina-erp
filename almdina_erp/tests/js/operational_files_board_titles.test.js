"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

function translateFactory(direction) {
    return (message, replacements) => {
        const arabic = direction === "rtl";
        const dictionary = arabic
            ? { "Board {0}": "لوح {0}", Offcut: "فضلة" }
            : { "Board {0}": "Board {0}", Offcut: "Offcut" };
        let text = dictionary[message] || String(message == null ? "" : message);
        if (Array.isArray(replacements)) {
            replacements.forEach((value, index) => {
                text = text.split(`{${index}}`).join(String(value));
            });
        }
        return text;
    };
}

function createMiniDocument() {
    function matches(node, selector) {
        if (!node) return false;
        if (selector === ".dco-sheet-card") return node.className === "dco-sheet-card";
        if (selector === ".dco-sheet-board") return node.className === "dco-sheet-board";
        if (selector === ".dco-piece") return String(node.className || "").split(/\s+/).includes("dco-piece");
        if (selector === ".dco-sheet-title > div") return node.role === "sheet-title-label";
        const sheetMatch = selector.match(/^\.dco-sheet-card\[data-sheet-no="(\d+)"\]$/);
        if (sheetMatch) return node.className === "dco-sheet-card" && node.dataset.sheetNo === sheetMatch[1];
        return false;
    }

    function walk(node, selector, found) {
        if (!node) return;
        if (matches(node, selector)) found.push(node);
        (node.children || []).forEach((child) => walk(child, selector, found));
    }

    function makeNode(className, extra = {}) {
        const node = {
            className,
            dataset: {},
            children: [],
            role: extra.role || "",
            textContent: extra.textContent || "",
            querySelector(selector) {
                const found = [];
                walk(this, selector, found);
                return found[0] || null;
            },
            querySelectorAll(selector) {
                const found = [];
                walk(this, selector, found);
                return found;
            },
        };
        return node;
    }

    function parseCards(html) {
        const cards = [];
        const cardRe = /<div class="dco-sheet-card"[\s\S]*?(?=<div class="dco-sheet-card"|$)/g;
        const blocks = String(html || "").match(cardRe) || [];
        blocks.forEach((block) => {
            const card = makeNode("dco-sheet-card");
            const sheetMatch = block.match(/data-sheet-no="([^"]+)"/);
            card.dataset.sheetNo = sheetMatch ? sheetMatch[1] : "";
            const titleMatch = block.match(/<div class="dco-sheet-title"[^>]*>\s*<div>([\s\S]*?)<\/div>/);
            const titleWrap = makeNode("dco-sheet-title");
            const titleLabel = makeNode("", { role: "sheet-title-label", textContent: titleMatch ? titleMatch[1] : "" });
            titleWrap.children.push(titleLabel);
            const board = makeNode("dco-sheet-board");
            const pieceMatches = block.match(/class="dco-piece[^"]*"/g) || [];
            pieceMatches.forEach(() => board.children.push(makeNode("dco-piece")));
            card.children.push(titleWrap, board);
            cards.push(card);
        });
        return cards;
    }

    const documentElement = { getAttribute: () => "rtl" };
    return {
        documentElement,
        head: { appendChild() {} },
        createElement(tag) {
            const node = makeNode(tag);
            Object.defineProperty(node, "innerHTML", {
                get() { return node._html || ""; },
                set(value) {
                    node._html = String(value || "");
                    node.children = parseCards(node._html);
                },
            });
            return node;
        },
    };
}

function loadRuntime({ direction = "ltr", reloadRendererAfterPresentation = false } = {}) {
    const translate = translateFactory(direction);
    const document = createMiniDocument();
    const windowObject = {
        document,
        AlmdinaLocale: {
            direction: () => direction,
            translate,
        },
    };
    const context = vm.createContext({
        window: windowObject,
        document,
        console,
        JSON,
        Number,
        String,
        Math,
        Set,
        Map,
        Array,
        Object,
        __: translate,
    });
    const files = [
        "public/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js",
        "public/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_source_presentation.js",
    ];
    files.forEach((file) => vm.runInContext(read(file), context, { filename: file }));
    if (reloadRendererAfterPresentation) {
        vm.runInContext(
            read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
            context,
            { filename: "door_cutting_order_cutting_plan_renderer.reload.js" },
        );
    }
    vm.runInContext(
        read("public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"),
        context,
        { filename: "door_cutting_order_operational_files_ux.js" },
    );
    return windowObject;
}

function boardPlan(sheetNos) {
    return {
        usable_board_width_cm: 122,
        usable_board_length_cm: 244,
        full_board_width_cm: 122,
        full_board_length_cm: 244,
        kerf_cm: 0.3,
        trim_cm: 0.5,
        sheets: sheetNos.map((sheetNo, index) => ({
            sheet_no: sheetNo,
            full_board_no: index + 1,
            resource_kind: "FULL_BOARD",
            pieces: [{
                x: 0,
                y: 0,
                w: 40,
                h: 40,
                original_w: 40,
                original_h: 40,
                area_m2: 0.16,
                label: String(sheetNo),
                piece_type: "Regular",
                rotated: false,
                piece_instance_id: `${sheetNo}:1`,
            }],
        })),
    };
}

function fiveBoardPlan() {
    return boardPlan([5, 4, 3, 2, 1]);
}

function cardTitle(card) {
    const title = card && card.querySelector(".dco-sheet-title > div");
    return title ? title.textContent : "";
}

function expectedTitle(direction, sheetNo) {
    return direction === "rtl" ? `لوح ${sheetNo}` : `Board ${sheetNo}`;
}

function assertBoardBinding(windowObject, layout, direction) {
    const ux = windowObject.AlmdinaOperationalFilesUX;
    assert.equal(typeof ux.boardsBySheet, "function");
    const cards = ux.boardsBySheet({ doc: { name: "ORD-5" } }, layout);
    assert.equal(cards.size, layout.sheets.length);
    layout.sheets.forEach((sheet) => {
        const card = cards.get(Number(sheet.sheet_no));
        assert.ok(card, `missing card for sheet_no ${sheet.sheet_no}`);
        assert.equal(card.dataset.sheetNo, String(sheet.sheet_no));
        assert.equal(card.dataset.fullBoardNo, String(sheet.full_board_no));
        assert.equal(cardTitle(card), expectedTitle(direction, sheet.sheet_no));
        assert.equal(
            ux.sheetCardActions(sheet).includes(`data-sheet-no="${sheet.sheet_no}"`),
            true,
            "open control must keep the physical sheet_no",
        );
        assert.equal(
            cardTitle(card).includes(String(sheet.sheet_no)),
            true,
            "card title must use the same sheet_no as the settings page",
        );
    });
}

function assertFiveBoardBinding(windowObject, direction) {
    const layout = fiveBoardPlan();
    assertBoardBinding(windowObject, layout, direction);
    const cards = windowObject.AlmdinaOperationalFilesUX.boardsBySheet({ doc: { name: "ORD-5" } }, layout);
    assert.equal(cardTitle(cards.get(5)), expectedTitle(direction, 5));
    assert.equal(cardTitle(cards.get(1)), expectedTitle(direction, 1));
    assert.notEqual(cardTitle(cards.get(5)), expectedTitle(direction, 1));
}

const ltrOnline = loadRuntime({ direction: "ltr", reloadRendererAfterPresentation: false });
assertFiveBoardBinding(ltrOnline, "ltr");
assertBoardBinding(ltrOnline, boardPlan([1]), "ltr");
assertBoardBinding(ltrOnline, boardPlan([2, 1]), "ltr");
assertBoardBinding(ltrOnline, boardPlan([7, 2, 9]), "ltr");

const rtlOnline = loadRuntime({ direction: "rtl", reloadRendererAfterPresentation: false });
assertFiveBoardBinding(rtlOnline, "rtl");

const ltrOfflineReload = loadRuntime({ direction: "ltr", reloadRendererAfterPresentation: true });
assert.equal(
    Boolean(ltrOfflineReload.AlmdinaCuttingPlanRender.__almadina179SourcePresentation),
    false,
    "reloading the raw renderer must drop the presentation wrap before boardsBySheet runs",
);
assertFiveBoardBinding(ltrOfflineReload, "ltr");

const rtlOfflineReload = loadRuntime({ direction: "rtl", reloadRendererAfterPresentation: true });
assertFiveBoardBinding(rtlOfflineReload, "rtl");

const uxSource = read("public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js");
assert.match(uxSource, /applyIdentityBoardTitles/);
assert.match(uxSource, /identityBoardLabel/);
assert.doesNotMatch(uxSource, /presentedBoardSources/);
assert.doesNotMatch(uxSource, /sheets\.reverse\(/);
assert.match(uxSource, /data-sheet-no="\$\{sheetNo\}"/);

console.log("operational_files_board_titles.test.js passed");
