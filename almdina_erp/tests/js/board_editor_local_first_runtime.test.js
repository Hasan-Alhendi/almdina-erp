"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const PIECE_A = "instance:pi-a";
const PIECE_B = "instance:pi-b";

function parseAttrs(raw) {
    const attrs = {};
    const re = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;
    let match;
    while ((match = re.exec(raw))) {
        attrs[match[1]] = match[2] != null ? match[2] : (match[3] != null ? match[3] : (match[4] != null ? match[4] : ""));
    }
    return attrs;
}

class MiniElement {
    constructor(tag, attrs, owner) {
        this.tagName = String(tag || "div").toUpperCase();
        this.attrs = attrs || {};
        this.owner = owner;
        this.children = [];
        this.parentElement = null;
        this.style = {};
        this.listeners = {};
        this.value = this.attrs.value || "";
        this.disabled = Object.prototype.hasOwnProperty.call(this.attrs, "disabled");
        this.dataset = {};
        Object.keys(this.attrs).forEach((key) => {
            if (key.indexOf("data-") !== 0) return;
            const name = key.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
            this.dataset[name] = this.attrs[key];
        });
        this.clientWidth = 900;
        this.clientHeight = 640;
        this.scrollLeft = 0;
        this.scrollTop = 0;
        this.offsetWidth = 180;
        this.offsetHeight = 28;
        this.isContentEditable = false;
        this.onclick = null;
        this._text = "";
        const classes = this;
        this.classList = {
            contains(name) { return classes.classNames().includes(name); },
            add(name) {
                if (!classes.classList.contains(name)) {
                    classes.attrs.class = `${classes.attrs.class || ""} ${name}`.trim();
                }
            },
            remove(name) {
                classes.attrs.class = classes.classNames().filter((item) => item !== name).join(" ");
            },
            toggle(name, force) {
                const on = force == null ? !classes.classList.contains(name) : Boolean(force);
                if (on) classes.classList.add(name);
                else classes.classList.remove(name);
            },
        };
    }

    classNames() {
        return String(this.attrs.class || "").split(/\s+/).filter(Boolean);
    }

    get className() { return this.attrs.class || ""; }
    set className(value) { this.attrs.class = String(value || ""); }

    getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    }

    setAttribute(name, value) {
        this.attrs[name] = String(value);
        if (name === "value") this.value = String(value);
        if (name === "disabled") this.disabled = true;
    }

    hasAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name);
    }

    addEventListener(type, fn) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
    }

    removeEventListener(type, fn) {
        this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== fn);
    }

    click() {
        if (typeof this.onclick === "function") this.onclick({ preventDefault() {}, target: this });
    }

    remove() {
        if (!this.parentElement) return;
        this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
        this.parentElement = null;
    }

    appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        return child;
    }

    focus() {}

    set innerHTML(value) {
        this._html = String(value == null ? "" : value);
        this.children = [];
        this._text = "";
        parseHtml(this._html, this);
    }

    get innerHTML() {
        return this._html || "";
    }

    get textContent() {
        return `${this._text || ""}${this.children.map((child) => child.textContent).join("")}`;
    }

    set outerHTML(value) {
        if (!this.parentElement) return;
        const parent = this.parentElement;
        const index = parent.children.indexOf(this);
        const holder = new MiniElement("div", {}, this.owner);
        holder.innerHTML = String(value == null ? "" : value);
        const replacement = holder.children[0] || null;
        if (!replacement) {
            this.remove();
            return;
        }
        replacement.parentElement = parent;
        parent.children[index] = replacement;
        this.parentElement = null;
    }

    insertAdjacentHTML(position, html) {
        const holder = new MiniElement("div", {}, this.owner);
        holder.innerHTML = String(html == null ? "" : html);
        const nodes = holder.children.slice();
        if (position === "beforebegin" && this.parentElement) {
            const parent = this.parentElement;
            const index = parent.children.indexOf(this);
            nodes.forEach((node, offset) => {
                node.parentElement = parent;
                parent.children.splice(index + offset, 0, node);
            });
            return;
        }
        if (position === "afterend" && this.parentElement) {
            const parent = this.parentElement;
            const index = parent.children.indexOf(this);
            nodes.forEach((node, offset) => {
                node.parentElement = parent;
                parent.children.splice(index + 1 + offset, 0, node);
            });
            return;
        }
        if (position === "afterbegin") {
            nodes.slice().reverse().forEach((node) => {
                node.parentElement = this;
                this.children.unshift(node);
            });
            return;
        }
        nodes.forEach((node) => this.appendChild(node));
    }

    getBoundingClientRect() {
        return {
            left: 0,
            top: 128,
            width: this.clientWidth,
            height: this.clientHeight,
            right: this.clientWidth,
            bottom: 128 + this.clientHeight,
        };
    }

    closest(selector) {
        let current = this;
        while (current) {
            if (matches(current, selector)) return current;
            current = current.parentElement;
        }
        return null;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const found = [];
        const visit = (node) => {
            node.children.forEach((child) => {
                if (matches(child, selector)) found.push(child);
                visit(child);
            });
        };
        visit(this);
        return found;
    }
}

function matchSimple(element, selector) {
    let rest = selector.trim();
    if (!rest) return false;
    if (/^[a-zA-Z]/.test(rest)) {
        const tag = rest.match(/^[a-zA-Z0-9:-]+/)[0];
        if (element.tagName !== tag.toUpperCase()) return false;
        rest = rest.slice(tag.length);
    }
    while (rest) {
        if (rest[0] === ".") {
            const name = rest.match(/^\.([A-Za-z0-9_-]+)/);
            if (!name || !element.classList.contains(name[1])) return false;
            rest = rest.slice(name[0].length);
        } else if (rest[0] === "[") {
            const body = rest.match(/^\[([^\]]+)\]/);
            if (!body) return false;
            const equals = body[1].match(/^([^=]+)="([^"]*)"$/);
            if (equals) {
                if (element.getAttribute(equals[1]) !== equals[2]) return false;
            } else if (element.getAttribute(body[1]) == null) return false;
            rest = rest.slice(body[0].length);
        } else {
            return false;
        }
    }
    return true;
}

function matches(element, selector) {
    return selector.split(",").some((part) => {
        const bits = part.trim().split(/\s+/).filter(Boolean);
        if (!bits.length || !matchSimple(element, bits[bits.length - 1])) return false;
        let cursor = element.parentElement;
        for (let index = bits.length - 2; index >= 0; index -= 1) {
            while (cursor && !matchSimple(cursor, bits[index])) cursor = cursor.parentElement;
            if (!cursor) return false;
            cursor = cursor.parentElement;
        }
        return true;
    });
}

function parseHtml(html, parent) {
    const re = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][\w:-]*)([^>]*?)(\/?)>/g;
    const stack = [parent];
    let match;
    let lastIndex = 0;
    const appendText = (value) => {
        if (!value) return;
        const current = stack[stack.length - 1];
        current._text = `${current._text || ""}${value}`;
    };
    while ((match = re.exec(html))) {
        appendText(html.slice(lastIndex, match.index));
        lastIndex = re.lastIndex;
        if (match[0].startsWith("<!--")) continue;
        const closing = match[1] === "/";
        const tag = match[2];
        const self = match[4] === "/" || VOID.has(tag.toLowerCase());
        if (closing) {
            for (let index = stack.length - 1; index > 0; index -= 1) {
                const found = stack[index].tagName.toLowerCase() === tag.toLowerCase();
                stack.pop();
                if (found) break;
            }
            continue;
        }
        const element = new MiniElement(tag, parseAttrs(match[3] || ""), parent.owner);
        stack[stack.length - 1].appendChild(element);
        if (!self) stack.push(element);
    }
    appendText(html.slice(lastIndex));
}

function projectionPayload() {
    return {
        order_name: "DCO-1",
        plan: { name: "PLAN-1" },
        capabilities: { edit_layout: true },
        editor_draft: {},
        freshness: {},
        projection: {
            board: { kerf_cm: 0.4, full_width_cm: 100, full_length_cm: 100 },
            layers: [{ match_key: "GEOMETRY" }],
            sheets: [
                { sheet_no: 1, full_width_cm: 100, full_length_cm: 100, applied_trim_width_cm: 0, applied_trim_length_cm: 0 },
                { sheet_no: 2, full_width_cm: 100, full_length_cm: 100, applied_trim_width_cm: 0, applied_trim_length_cm: 0 },
            ],
            pieces: [
                {
                    piece_id: 1,
                    piece_instance_id: "pi-a",
                    label: "A",
                    sheet_no: 1,
                    placement_cm: { x: 10, y: 10, w: 20, h: 20 },
                    allow_rotation: 1,
                    allow_rotation_proven: 1,
                },
                {
                    piece_id: 2,
                    piece_instance_id: "pi-b",
                    label: "B",
                    sheet_no: 2,
                    placement_cm: { x: 10, y: 10, w: 20, h: 20 },
                    allow_rotation: 1,
                    allow_rotation_proven: 1,
                },
            ],
            elements: [
                {
                    element_id: "e1",
                    kind: "finished_outline",
                    piece_id: 1,
                    piece_instance_id: "pi-a",
                    sheet_no: 1,
                    layer_match_key: "GEOMETRY",
                    geometry: { outer: [[100, 100], [300, 100], [300, 300], [100, 300]] },
                },
                {
                    element_id: "e2",
                    kind: "finished_outline",
                    piece_id: 2,
                    piece_instance_id: "pi-b",
                    sheet_no: 2,
                    layer_match_key: "GEOMETRY",
                    geometry: { outer: [[100, 100], [300, 100], [300, 300], [100, 300]] },
                },
            ],
        },
    };
}

function loadEditor(options = {}) {
    const windowListeners = [];
    const documentNode = new MiniElement("html", {}, null);
    const body = new MiniElement("body", {}, null);
    documentNode.appendChild(body);
    const payload = options.payload || projectionPayload();
    const server = {
        calls: 0,
        delayMs: Number(options.serverDelayMs || 0),
        payload: options.serverPayload || payload,
        failFirst: options.failFirst === true,
        release: null,
    };
    const context = {
        console,
        setTimeout,
        clearTimeout,
        requestAnimationFrame(fn) { return setTimeout(fn, 0); },
        cancelAnimationFrame(id) { clearTimeout(id); },
        innerHeight: 900,
        innerWidth: 1400,
        navigator: { onLine: options.onLine !== false },
        __: (message) => message,
        frappe: {
            utils: { escape_html: (value) => String(value == null ? "" : value) },
            boot: { lang: "ar" },
            session: { user: "editor@example.com" },
            call({ callback, error }) {
                server.calls += 1;
                const finish = () => {
                    if (server.failFirst && server.calls === 1) {
                        if (typeof error === "function") error({ message: "offline" });
                        return;
                    }
                    callback({ message: server.payload });
                };
                if (options.holdServer) {
                    server.release = finish;
                    return;
                }
                if (server.delayMs) setTimeout(finish, server.delayMs);
                else finish();
            },
            show_alert() {},
            msgprint() {},
            set_route() {},
        },
    };
    context.window = context;
    context.globalThis = context;
    context.navigator = context.navigator;
    if (options.localPayload) {
        const revalidateState = {
            calls: 0,
            release: null,
            result: options.revalidateResult || null,
        };
        context.almdina = {
            dcoCache: {
                runtimeContext() { return { enabled: true, user: "editor@example.com" }; },
                whenLocallyEnabled() { return Promise.resolve(true); },
                boardEditor: {
                    readForOpen: async () => ({ ready: true, payload: options.localPayload, reasons: [] }),
                    revalidate: () => {
                        revalidateState.calls += 1;
                        if (options.holdRevalidate) {
                            return new Promise((resolve) => {
                                revalidateState.release = () => resolve(
                                    revalidateState.result || { ok: true, payload: options.serverPayload || options.localPayload }
                                );
                            });
                        }
                        if (options.failRevalidateOnce && revalidateState.calls === 1) {
                            return Promise.resolve({ ok: false, offline: true, payload: null });
                        }
                        return Promise.resolve(
                            revalidateState.result || { ok: true, payload: options.serverPayload || options.localPayload }
                        );
                    },
                    noteOpen() {},
                },
            },
        };
        context.__revalidateState = revalidateState;
    }
    context.__server = server;
    context.document = {
        body,
        documentElement: documentNode,
        createElement(tag) { return new MiniElement(tag, {}, context.document); },
        createElementNS(_ns, tag) { return new MiniElement(tag, {}, context.document); },
        querySelector(selector) { return body.querySelector(selector) || documentNode.querySelector(selector); },
        querySelectorAll(selector) { return body.querySelectorAll(selector); },
        getElementById() { return null; },
        addEventListener() {},
        removeEventListener() {},
        head: { appendChild() {} },
    };
    context.addEventListener = (eventName, handler, options) => {
        windowListeners.push({ eventName, handler, options });
    };
    context.removeEventListener = (eventName, handler) => {
        const index = windowListeners.findIndex((row) => row.eventName === eventName && row.handler === handler);
        if (index >= 0) windowListeners.splice(index, 1);
    };
    context.getComputedStyle = () => ({ getPropertyValue() { return ""; } });
    vm.createContext(context);

    [
        "public/js/almdina_ui.js",
        "public/js/frontend_foundation.js",
        "public/js/board_editor/api.js",
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/distribution.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/snap_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/board_editor/transform_geometry.js",
        "public/js/board_editor/measure_geometry.js",
        "public/js/board_editor/position_geometry.js",
        "public/js/board_editor/alignment_geometry.js",
        "public/js/board_editor/marquee_geometry.js",
        "public/js/board_editor/move_interaction.js",
        "public/js/board_editor/rotation_interaction.js",
        "public/js/board_editor/measure_interaction.js",
        "public/js/board_editor/marquee_interaction.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
        "public/js/board_editor/plan_display_style.js",
        "public/js/board_editor/plan_edge_marks.js",
        "public/js/board_editor/editor_mode.js",
        "public/js/board_editor/drawing_space.js",
        "public/js/board_editor/drawing_model.js",
        "public/js/board_editor/drawing_compile.js",
        "public/js/board_editor/drawing_snap.js",
        "public/js/board_editor/drawing_reference.js",
        "public/js/board_editor/store.js",
        "public/js/board_editor/canvas_renderer.js",
        "public/js/board_editor/drawing_properties_panel.js",
        "public/js/board_editor/sidebar_renderer.js",
        "public/js/board_editor/right_sidebar_renderer.js",
        "public/js/board_editor/controller.js",
    ].forEach((relative) => {
        vm.runInContext(fs.readFileSync(path.join(root, relative), "utf8"), context, { filename: relative });
    });

    let lastStore = null;
    const originalCreateStore = context.window.AlmdinaBoardEditor.createStore;
    context.window.AlmdinaBoardEditor.createStore = function wrapped(payloadArg) {
        lastStore = originalCreateStore(payloadArg);
        return lastStore;
    };

    return {
        context,
        body,
        windowListeners,
        server,
        revalidateState: context.__revalidateState,
        getStore() { return lastStore; },
        keydownCount() {
            return windowListeners.filter((row) => row.eventName === "keydown").length;
        },
        dispatch(event) {
            const full = Object.assign({
                preventDefault() { this.defaultPrevented = true; },
                target: body,
                defaultPrevented: false,
                shiftKey: false,
                altKey: false,
                metaKey: false,
                ctrlKey: false,
            }, event);
            windowListeners
                .filter((row) => row.eventName === "keydown")
                .forEach((row) => row.handler(full));
            return full;
        },
        mount() {
            const wrapper = new MiniElement("div", {}, context.document);
            const pageBody = new MiniElement("div", { class: "page-body" }, context.document);
            const section = new MiniElement("div", { class: "layout-main-section" }, context.document);
            pageBody.appendChild(section);
            wrapper.appendChild(pageBody);
            body.appendChild(wrapper);
            const controller = context.window.AlmdinaBoardEditor.WorkspaceController.mount(wrapper);
            return { wrapper, section, controller };
        },
    };
}

function piece(store, key) {
    return store.snapshot().session.pieces[key];
}

function fingerprint(store) {
    return JSON.stringify(store.snapshot().session);
}

async function openEditor(harness) {
    const mounted = harness.mount();
    await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
    const store = harness.getStore();
    assert.ok(store, "board editor store must exist after open");
    return { ...mounted, store };
}

function movePiece(harness, store, key, dx) {
    const session = store.snapshot().session;
    const next = harness.context.window.AlmdinaBoardEditor.MoveGeometry.applyPieceMove(session, {
        piece_key: key,
        local_x_mm: session.pieces[key].local_x_mm + dx,
        local_y_mm: session.pieces[key].local_y_mm,
        target_sheet_no: session.pieces[key].sheet_no,
    });
    store.commitSession(next);
}

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function bannerText(section) {
    const banner = section.querySelector("[data-abe-local-copy]");
    return banner ? String(banner.textContent || "") : "";
}

async function main() {
    const localPayload = projectionPayload();
    localPayload.plan.content_revision_token = "rev-1";
    localPayload.freshness = { content_revision_token: "rev-1" };
    const newerPayload = projectionPayload();
    newerPayload.plan.content_revision_token = "rev-2";
    newerPayload.freshness = { content_revision_token: "rev-2" };
    newerPayload.projection.pieces[0].placement_cm = { x: 40, y: 10, w: 20, h: 20 };

    {
        const harness = loadEditor({
            localPayload,
            holdRevalidate: true,
            serverPayload: localPayload,
        });
        const mounted = harness.mount();
        const openStarted = Date.now();
        const openPromise = mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        await openPromise;
        const store = harness.getStore();
        assert.ok(store, "local editor must paint before the server revalidation finishes");
        assert.ok(Date.now() - openStarted < 500, "local open must not wait for the held server response");
        assert.match(bannerText(mounted.section), /local copy of the board editor/);
        assert.equal(harness.server.calls, 0, "official Api.load must not run when a local copy is ready");
        await wait(20);
        assert.equal(harness.revalidateState.calls, 1);
        harness.revalidateState.release();
        await wait(20);
        assert.equal(bannerText(mounted.section), "", "matching revalidation must hide the local-copy banner");
        assert.equal(store.snapshot().canUndo, false);
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            holdRevalidate: true,
            serverPayload: newerPayload,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        const store = harness.getStore();
        const startX = piece(store, PIECE_A).local_x_mm;
        movePiece(harness, store, PIECE_A, 25);
        assert.equal(piece(store, PIECE_A).local_x_mm, startX + 25);
        await wait(20);
        harness.revalidateState.release();
        await wait(30);
        assert.equal(
            piece(harness.getStore(), PIECE_A).local_x_mm,
            startX + 25,
            "a newer server copy must not discard an edit made while waiting",
        );
        assert.match(bannerText(mounted.section), /Plan source changed while editing/);
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            failRevalidateOnce: true,
            serverPayload: localPayload,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        await wait(20);
        assert.equal(harness.revalidateState.calls, 1);
        assert.match(bannerText(mounted.section), /local copy of the board editor/);
        await wait(1700);
        assert.ok(harness.revalidateState.calls >= 2, "a transient revalidation failure must retry");
        await wait(20);
        assert.equal(bannerText(mounted.section), "");
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            holdServer: true,
            serverPayload: localPayload,
        });
        const mounted = harness.mount();
        const openPromise = mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        await wait(30);
        assert.equal(harness.getStore(), null, "without a local copy the official server path must wait");
        harness.server.release();
        await openPromise;
        assert.ok(harness.getStore(), "official open still works when no local copy exists");
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            holdRevalidate: true,
            serverPayload: localPayload,
            onLine: false,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        assert.ok(harness.getStore(), "offline local open must paint the stored editor");
        assert.match(bannerText(mounted.section), /Saving requires a connection to the server/);
        assert.equal(harness.revalidateState.calls, 0, "offline open must not start a server revalidation");
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            holdRevalidate: true,
            serverPayload: newerPayload,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        const store = harness.getStore();
        const startX = piece(store, PIECE_A).local_x_mm;
        await wait(20);
        harness.revalidateState.release();
        await wait(30);
        assert.notEqual(
            piece(harness.getStore(), PIECE_A).local_x_mm,
            startX,
            "a newer official copy must replace a clean local editor",
        );
        assert.equal(bannerText(mounted.section), "");
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            revalidateResult: { ok: false, permission_denied: true, payload: null },
            serverPayload: localPayload,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        await wait(30);
        assert.match(String(mounted.section.textContent || ""), /Permission denied/);
        mounted.controller.suspend();
    }

    {
        const harness = loadEditor({
            localPayload,
            holdRevalidate: true,
            serverPayload: newerPayload,
        });
        const mounted = harness.mount();
        await mounted.controller.open({ orderName: "DCO-1", planName: "PLAN-1" });
        await wait(20);
        const before = fingerprint(harness.getStore());
        mounted.controller.suspend();
        harness.revalidateState.release();
        await wait(30);
        assert.equal(fingerprint(harness.getStore()), before, "a late revalidation must not mutate a suspended editor session");
    }

    const englishUndo = { key: "z", code: "KeyZ", ctrlKey: true };
    const arabicUndo = { key: "ئ", code: "KeyZ", ctrlKey: true };
    const macUndo = { key: "z", code: "KeyZ", metaKey: true };
    const arabicMacUndo = { key: "ئ", code: "KeyZ", metaKey: true };

    // 1-2) English and Arabic Ctrl+Z restore the same layout once.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const before = fingerprint(store);
        movePiece(harness, store, PIECE_A, 20);
        const moved = fingerprint(store);
        assert.notEqual(moved, before);
        harness.dispatch(englishUndo);
        assert.equal(fingerprint(store), before);
        assert.equal(store.snapshot().canUndo, false);

        movePiece(harness, store, PIECE_A, 20);
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(store), before);
        assert.equal(store.snapshot().canUndo, false);
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(store), before, "a second Arabic Ctrl+Z must not invent extra history");
    }

    // Cmd+Z remains supported, including the Arabic layout.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const before = fingerprint(store);
        movePiece(harness, store, PIECE_A, 15);
        harness.dispatch(macUndo);
        assert.equal(fingerprint(store), before);
        movePiece(harness, store, PIECE_A, 15);
        harness.dispatch(arabicMacUndo);
        assert.equal(fingerprint(store), before);
    }

    // 3) Consecutive undos in both layouts.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const origin = fingerprint(store);
        movePiece(harness, store, PIECE_A, 10);
        const afterFirst = fingerprint(store);
        movePiece(harness, store, PIECE_A, 10);
        harness.dispatch(englishUndo);
        assert.equal(fingerprint(store), afterFirst);
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(store), origin);
    }

    // 4) Undo after moving a piece.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const startX = piece(store, PIECE_A).local_x_mm;
        movePiece(harness, store, PIECE_A, 25);
        assert.equal(piece(store, PIECE_A).local_x_mm, startX + 25);
        harness.dispatch(arabicUndo);
        assert.equal(piece(store, PIECE_A).local_x_mm, startX);
    }

    // 5) Undo after rotating a piece.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const start = Number(piece(store, PIECE_A).rotation_deg) || 0;
        const rotated = harness.context.window.AlmdinaBoardEditor.RotationGeometry.applyPieceRotation(
            store.snapshot().session,
            PIECE_A,
            90
        );
        store.commitSession(rotated);
        assert.equal(Number(piece(store, PIECE_A).rotation_deg) || 0, 90);
        harness.dispatch(englishUndo);
        assert.equal(Number(piece(store, PIECE_A).rotation_deg) || 0, start);
        store.commitSession(rotated);
        harness.dispatch(arabicUndo);
        assert.equal(Number(piece(store, PIECE_A).rotation_deg) || 0, start);
    }

    // 6) Undo after mirroring a piece.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const mirrored = harness.context.window.AlmdinaBoardEditor.TransformGeometry.applyBoardFlip(
            store.snapshot().session,
            PIECE_A,
            "h"
        );
        assert.equal(mirrored.ok, true);
        store.commitSession(mirrored.session);
        assert.equal(piece(store, PIECE_A).flip_h, true);
        harness.dispatch(arabicUndo);
        assert.equal(Boolean(piece(store, PIECE_A).flip_h), false);
    }

    // 7) Undo after moving a piece to another board.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        const session = store.snapshot().session;
        const transferred = harness.context.window.AlmdinaBoardEditor.MoveGeometry.applyPieceMove(session, {
            piece_key: PIECE_A,
            local_x_mm: 400,
            local_y_mm: 400,
            target_sheet_no: 2,
        });
        store.commitSession(transferred);
        assert.equal(Number(piece(store, PIECE_A).sheet_no), 2);
        harness.dispatch(arabicUndo);
        assert.equal(Number(piece(store, PIECE_A).sheet_no), 1);
        assert.equal(Number(piece(store, PIECE_B).sheet_no), 2);
    }

    // 8) Toolbar undo still restores the previous layout.
    {
        const harness = loadEditor();
        const { store, section } = await openEditor(harness);
        const before = fingerprint(store);
        movePiece(harness, store, PIECE_A, 12);
        const undoButton = section.querySelector(".abe-undo");
        assert.ok(undoButton, "board editor undo button must render");
        undoButton.click();
        assert.equal(fingerprint(store), before);
    }

    // 9) Redo remains available through Ctrl+Y and Ctrl+Shift+Z.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        movePiece(harness, store, PIECE_A, 18);
        const moved = fingerprint(store);
        harness.dispatch(englishUndo);
        harness.dispatch({ key: "y", code: "KeyY", ctrlKey: true });
        assert.equal(fingerprint(store), moved);
        harness.dispatch(englishUndo);
        harness.dispatch({ key: "z", code: "KeyZ", ctrlKey: true, shiftKey: true });
        assert.equal(fingerprint(store), moved);
        harness.dispatch(englishUndo);
        const beforeArabicShift = fingerprint(store);
        harness.dispatch({ key: "ئ", code: "KeyZ", ctrlKey: true, shiftKey: true });
        assert.equal(fingerprint(store), beforeArabicShift, "Arabic Ctrl+Shift+Z must not trigger undo");
        assert.equal(store.snapshot().canRedo, true);
    }

    // 10) Typing in an input keeps native text undo; editor undo stays inactive.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        movePiece(harness, store, PIECE_A, 14);
        const moved = fingerprint(store);
        const input = new MiniElement("input", { type: "text" }, harness.context.document);
        harness.dispatch({ ...arabicUndo, target: input });
        assert.equal(fingerprint(store), moved);
        harness.dispatch({ ...englishUndo, target: input });
        assert.equal(fingerprint(store), moved);
    }

    // 11) Opening and closing the editor must not stack undo listeners.
    {
        const harness = loadEditor();
        let mounted = await openEditor(harness);
        assert.equal(harness.keydownCount(), 1);
        movePiece(harness, mounted.store, PIECE_A, 11);
        harness.dispatch(arabicUndo);
        const restored = fingerprint(mounted.store);
        mounted.controller.suspend();
        assert.equal(harness.keydownCount(), 0);
        mounted = await openEditor(harness);
        assert.equal(harness.keydownCount(), 1);
        const before = fingerprint(mounted.store);
        movePiece(harness, mounted.store, PIECE_A, 11);
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(mounted.store), before);
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(mounted.store), before);
        mounted.controller.suspend();
        mounted = await openEditor(harness);
        assert.equal(harness.keydownCount(), 1);
        movePiece(harness, mounted.store, PIECE_A, 11);
        const moved = fingerprint(mounted.store);
        harness.dispatch(englishUndo);
        assert.notEqual(moved, fingerprint(mounted.store));
        assert.equal(mounted.store.snapshot().canUndo, false);
        assert.equal(typeof restored, "string");
    }

    // 12) Drawing mode keeps its own history; board undo does not run there.
    {
        const harness = loadEditor();
        const { store } = await openEditor(harness);
        movePiece(harness, store, PIECE_A, 16);
        const moved = fingerprint(store);
        store.setEditorMode("drawing");
        harness.dispatch(englishUndo);
        assert.equal(fingerprint(store), moved, "drawing mode must not undo the board layout");
        harness.dispatch(arabicUndo);
        assert.equal(fingerprint(store), moved, "Arabic Ctrl+Z in drawing mode must not undo the board layout");
        store.setEditorMode("board");
        harness.dispatch(arabicUndo);
        assert.notEqual(fingerprint(store), moved);
    }

    const controller = fs.readFileSync(path.join(root, "public/js/board_editor/controller.js"), "utf8");
    assert.match(controller, /event\.code === "KeyZ" && !event\.shiftKey/);
    assert.match(controller, /event\.metaKey \|\| event\.ctrlKey/);
    assert.doesNotMatch(
        controller.slice(controller.indexOf("const mod = event.metaKey || event.ctrlKey;")),
        /String\(event\.key\)\.toLowerCase\(\) === "z" && !event\.shiftKey/
    );

    console.log("board editor undo keyboard ok");
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
