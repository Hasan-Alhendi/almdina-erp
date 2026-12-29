/* global loadPyodide */
"use strict";

const PYODIDE_BASE = "/assets/almdina_erp/cnc_engine/pyodide/";
const ENGINE_BASE = "/assets/almdina_erp/cnc_engine/";

let pyodide = null;
let starting = null;

async function sha256Hex(buffer) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fetchVerifiedText(url, expectedSha) {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) throw new Error(`engine_asset_missing:${url}`);
    const buffer = await response.arrayBuffer();
    if (expectedSha) {
        const hash = await sha256Hex(buffer);
        if (hash !== expectedSha) throw new Error(`engine_asset_mismatch:${url}`);
    }
    return new TextDecoder().decode(buffer);
}

async function fetchJson(url) {
    const response = await fetch(url, { credentials: "same-origin" });
    if (!response.ok) throw new Error(`engine_asset_missing:${url}`);
    return response.json();
}

async function ensureEngine() {
    if (pyodide) return pyodide;
    if (starting) return starting;
    starting = (async () => {
        importScripts(`${PYODIDE_BASE}pyodide.js`);
        const runtime = await loadPyodide({ indexURL: PYODIDE_BASE });
        const manifest = await fetchJson(`${ENGINE_BASE}manifest.json`);
        if (String(manifest.engine_version || "") !== "cnc-local-1") throw new Error("engine_version_mismatch");
        runtime.FS.mkdirTree("/engine");
        for (const file of manifest.files || []) {
            const relative = String(file.path || "");
            if (!relative || relative.includes("..")) throw new Error("engine_manifest_invalid");
            const dest = `/engine/almdina_erp/almdina_erp/${relative}`;
            runtime.FS.mkdirTree(dest.split("/").slice(0, -1).join("/"));
            runtime.FS.writeFile(dest, await fetchVerifiedText(
                `${ENGINE_BASE}python/almdina_erp/almdina_erp/${relative}`,
                String(file.sha256 || ""),
            ));
        }
        runtime.runPython("import sys; sys.path.insert(0, '/engine')");
        pyodide = runtime;
        return runtime;
    })();
    try {
        return await starting;
    } catch (error) {
        starting = null;
        throw error;
    }
}

self.onmessage = async (event) => {
    const message = event.data || {};
    const id = message.id;
    try {
        if (message.action === "start") {
            const started = Date.now();
            await ensureEngine();
            self.postMessage({ id, ok: true, result: { started_ms: Date.now() - started } });
            return;
        }
        const runtime = await ensureEngine();
        runtime.globals.set("request_json", JSON.stringify(message.request || {}));
        runtime.globals.set("action_name", String(message.action || ""));
        const raw = runtime.runPython(`
import json
from almdina_erp.almdina_erp.application.cnc.local_engine import run_local_engine
json.dumps(run_local_engine(action_name, json.loads(request_json)))
`);
        const payload = JSON.parse(raw);
        self.postMessage({ id, ok: payload.ok === true, result: payload.result, error: payload.error, code: payload.code });
    } catch (error) {
        self.postMessage({ id, ok: false, error: String(error && error.message || error), code: "engine_worker_failed" });
    }
};
