"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js/door_cutting_order");
const settings = {
    packing_mode: "smart", cutting_machine_type: "CNC Router", kerf_mm: 3,
    trim_margin_mm: 0, optimization_time_limit_sec: 200,
    liner_tool_diameter_mm: 3, handle_recess_tool_diameter_mm: 6,
    rear_groove_tool_diameter_mm: 5,
};
const candidates = ["a", "b"].map((id, index) => ({
    candidate_id: id,
    manufacturing_status: "Validated",
    summary: { settings, totals: { required_boards: index + 1 }, quality: { largest_reusable_free_area_m2: 0.4 }, validation: { status: "Valid", needs_recalculation: false } },
}));
const plan = id => ({ sheets: [{ id }], preview_candidate_id: id });
const previewPayload = (id) => ({
    preview_id: id, order_name: "DCO", source_plan_name: "CP", source_plan_revision: 1,
    source_plan_modified: "before", candidates, candidate_id: "a", plan: plan("a"),
    summary: { ...candidates[0].summary, cost: { total_cost_usd: 12 } },
    can_continue: true, search_budget_sec: 200, expires_in_sec: 900,
});

async function waitUntil(predicate, label) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    throw new Error(label || "condition was not reached");
}

async function waitForSearchWait(getFinish, previous, label) {
    await waitUntil(() => typeof getFinish() === "function" && getFinish() !== previous, label);
    return getFinish();
}

async function run() {
    const frm = { doctype: "Door Cutting Order", doc: { name: "DCO" } };
    let searches = 0, results = 0, commits = 0, cancels = 0, restores = 0;
    let finishSearch;
    let currentIdentity = "DCO";
    const window = {
        cur_frm: frm,
        addEventListener() {},
        dispatchEvent() {},
        setTimeout() { return 1; },
        clearTimeout() {},
        AlmdinaDocumentContext: {
            formIdentity: f => f.doc.name,
            capture: () => ({ identity: currentIdentity, generation: 1 }),
            isCurrent: () => currentIdentity === frm.doc.name,
            isSameDocument: () => currentIdentity === frm.doc.name,
            schedule() { return 1; },
            cancelEffect() {},
            registerCleanup() {},
        },
        AlmdinaPlanWorkspaceAPI: {
            async preview() { return previewPayload("p1"); },
            async continueSearch() {
                searches += 1;
                return { job_id: "job-1", preview_id: "p1", status: "queued", generation: 1 };
            },
            async searchStatus() { return { job_id: "job-1", preview_id: "p1", status: "running", generation: 1 }; },
            async searchResult() { results += 1; return previewPayload("p2"); },
            async acknowledgeSearch() { return previewPayload("p2"); },
            async cancelSearch() { cancels += 1; return { status: "cancelling" }; },
            async restorePreview() {
                restores += 1;
                return {
                    preview: previewPayload("p1"),
                    search: { job_id: "job-1", preview_id: "p1", status: "running", generation: 1 },
                };
            },
            async selectCandidate(name, token, id) {
                return { preview_id: token, order_name: name, candidate_id: id, plan: plan(id), summary: candidates.find(c => c.candidate_id === id).summary };
            },
            async commitPreview(name, token, id) {
                commits += 1;
                return {
                    exact_preview_commit: true, committed_preview_id: token, committed_candidate_id: id, name,
                    cutting_plan: "CP", plan_revision: 1, plan_source_type: "System", plan_status: "Draft", ...settings,
                };
            },
        },
        AlmdinaPlanPreviewSearchJob: {
            waitForTerminal() {
                finishSearch = null;
                return new Promise(resolve => { finishSearch = resolve; });
            },
        },
    };
    const context = vm.createContext({
        window, frappe: { msgprint() {}, utils: { escape_html: String } },
        CustomEvent: class {}, Date, __: m => m, console,
        setTimeout() { return 1; },
        clearTimeout() {},
    });
    vm.runInContext(fs.readFileSync(path.join(root, "cutting_plan/door_cutting_order_plan_preview_session.js"), "utf8"), context);
    const owner = window.AlmdinaPlanPreviewSession;
    assert.equal(await owner.preview(frm, settings), true);
    const pending = owner.continueSearch(frm);
    finishSearch = await waitForSearchWait(() => finishSearch, null, "search wait did not start");
    const during = owner.snapshot(frm);
    assert.equal(during.status, "ready");
    assert.equal(during.previewId, "p1");
    assert.equal(during.searchBusy, true);
    assert.equal(owner.isCommittable(frm), true, "search must not mark a valid preview unsavable");
    assert.equal(owner.isBusy(frm), false, "search must not freeze the preview session");
    assert.equal(await owner.selectCandidate(frm, "b"), true);
    assert.equal(owner.previewPlan(frm).sheets[0].id, "b");
    assert.equal(await owner.continueSearch(frm), false, "duplicate continue is ignored while searching");
    const firstFinish = finishSearch;
    firstFinish({ job_id: "job-1", status: "completed", generation: 1 });
    assert.equal(await pending, true);
    assert.equal(searches, 1);
    assert.equal(results, 1);
    assert.equal(owner.snapshot(frm).previewId, "p2");
    assert.equal(owner.isCommittable(frm), true);

    await owner.preview(frm, settings);
    const failing = owner.continueSearch(frm);
    const failFinish = await waitForSearchWait(() => finishSearch, firstFinish, "failed search did not start");
    failFinish({ job_id: "job-1", status: "failed", error: "worker died", generation: 1 });
    await assert.rejects(failing);
    const failed = owner.snapshot(frm);
    assert.equal(failed.previewId, "p1");
    assert.equal(failed.status, "ready");
    assert.equal(owner.isCommittable(frm), true);
    assert.match(failed.searchError, /keep working with the current plan/);

    await owner.preview(frm, settings);
    const savingDuringSearch = owner.continueSearch(frm);
    const saveFinish = await waitForSearchWait(() => finishSearch, failFinish, "save-during-search did not start");
    const receipt = await owner.commit(frm);
    assert.equal(receipt.committed_preview_id, "p1");
    assert.equal(cancels > 0, true);
    saveFinish({ job_id: "job-1", status: "cancelled", generation: 1 });
    await savingDuringSearch;
    assert.equal(commits, 1);

    await owner.preview(frm, settings);
    const navigating = owner.continueSearch(frm);
    const navFinish = await waitForSearchWait(() => finishSearch, saveFinish, "navigation search did not start");
    const cancelsBeforeDetach = cancels;
    owner.detach(frm);
    assert.equal(cancels, cancelsBeforeDetach, "leaving the order must not cancel the background search");
    navFinish({ job_id: "job-1", status: "running", generation: 1 });
    await navigating;
    assert.equal(await owner.restore(frm), true);
    assert.equal(restores, 1);
    assert.equal(owner.snapshot(frm).previewId, "p1");
    assert.equal(owner.snapshot(frm).searchBusy, true);
    const restoreFinish = await waitForSearchWait(() => finishSearch, navFinish, "restore did not resume the search wait");
    restoreFinish({ job_id: "job-1", status: "completed", generation: 1 });
    await waitUntil(() => owner.snapshot(frm).previewId === "p2", "restored search result was not applied");
    assert.equal(owner.isCommittable(frm), true);

    await owner.preview(frm, settings);
    const invalidated = owner.continueSearch(frm);
    const invalidateFinish = await waitForSearchWait(() => finishSearch, restoreFinish, "invalidate search did not start");
    assert.equal(owner.invalidate(frm), true);
    assert.equal(cancels > cancelsBeforeDetach, true);
    invalidateFinish({ job_id: "job-1", status: "cancelled", generation: 1 });
    await invalidated;
    assert.equal(owner.snapshot(frm).status, "stale");
    assert.equal(owner.isCommittable(frm), false);

    const again = owner.continueSearch(frm);
    assert.equal(await again, false, "duplicate continue is ignored while idle without a ready preview");
    owner.reset(frm);
    console.log("Background preview search session tests passed");
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
