(() => {
    "use strict";

    const root = window.AlmdinaDcoRecovery = window.AlmdinaDcoRecovery || Object.create(null);
    if (root.EditRecovery) return;

    class EditRecoveryError extends Error {
        constructor(code, message) {
            super(message);
            this.name = "EditRecoveryError";
            this.code = code;
        }
    }

    function fail(code, message) {
        throw new EditRecoveryError(code, message);
    }

    function validateRecord(record, identity) {
        if (
            !record
            || !identity
            || !identity.site
            || !identity.user
            || !identity.draft_id
            || !identity.target_name
            || record.mode !== "EDIT"
            || record.dirty_scope !== "DCO"
            || record.target_doctype !== "Door Cutting Order"
            || identity.target_doctype !== "Door Cutting Order"
            || String(record.target_name || "") !== String(identity.target_name || "")
            || String(record.draft_id || "") !== String(identity.draft_id)
            || !String(record.session_origin_modified || "").trim()
            || !String(record.expected_server_modified || "").trim()
            || !Number.isSafeInteger(Number(record.recovery_revision))
        ) {
            fail("invalid_edit_draft", "Only this user's matching DCO edit draft can be restored");
        }
        const projection = root.Projection;
        if (!projection) fail("dependency_unavailable", "Recovery projection is unavailable");
        let payload;
        try {
            payload = projection.deserialize(record.payload, "DCO");
        } catch (error) {
            fail(String(error && error.code || "invalid_edit_draft"), "The DCO edit draft is invalid");
        }
        if (
            payload.plan_workspace_draft !== null
            || payload.cost_workspace_draft !== null
            || payload.special_shape_drafts.length !== 0
        ) {
            fail("invalid_edit_draft", "EDIT recovery accepts DCO requirements only");
        }
        return payload.dco;
    }

    function buildAllowlistedPatch(doc, dco) {
        const projection = root.Projection;
        if (!projection || !doc || !Array.isArray(doc.pieces) || !Array.isArray(dco && dco.pieces)) {
            fail("invalid_edit_document", "The current DCO rows are unavailable");
        }
        const currentRows = doc.pieces;
        const rowsByName = new Map();
        currentRows.forEach((row) => {
            const name = String(row && row.name || "").trim();
            if (!name || rowsByName.has(name)) {
                fail("row_identity_conflict", "The current DCO contains an invalid piece identity");
            }
            rowsByName.set(name, row);
        });
        const seen = new Set();
        const piecePatches = dco.pieces.map((piece) => {
            const key = String(piece && piece.piece_key || "").trim();
            if (!key || seen.has(key)) {
                fail("row_identity_conflict", "The DCO edit draft contains a duplicate piece identity");
            }
            seen.add(key);
            const existing = rowsByName.has(key);
            const values = {};
            projection.PIECE_FIELDS.forEach((fieldname) => {
                // The drawing workspace owns documentation and persists it separately.
                if (fieldname === "special_shape_drawing_json") return;
                if (Object.prototype.hasOwnProperty.call(piece, fieldname)) {
                    values[fieldname] = piece[fieldname];
                }
            });
            return Object.freeze({
                piece_key: key,
                existing_name: existing ? key : null,
                values: Object.freeze(values),
            });
        });
        const headers = {};
        projection.HEADER_FIELDS.forEach((fieldname) => {
            if (Object.prototype.hasOwnProperty.call(dco, fieldname)) {
                headers[fieldname] = dco[fieldname];
            }
        });
        return Object.freeze({
            headers: Object.freeze(headers),
            pieces: Object.freeze(piecePatches),
        });
    }

    function inputsMatch(doc, patch, { saved = false } = {}) {
        const matches = (row, values) => Object.entries(values).every(([key, value]) =>
            valuesMatch(row[key], value, key));
        return Boolean(doc && Array.isArray(doc.pieces) && doc.pieces.length === patch.pieces.length
            && matches(doc, patch.headers) && patch.pieces.every((piece, index) => {
                const row = doc.pieces[index];
                return row && (!piece.existing_name || row.name === piece.existing_name)
                    && (!saved || row.name && !row.__islocal)
                    && matches(row, piece.values);
            }));
    }

    function valuesMatch(left, right, field = "") {
        const empty = value => value === undefined || value === null || value === "";
        if (left === right || (empty(left) && empty(right))) return true;
        const canonical = root.Projection.canonicalStringify;
        if ((field.endsWith("_json") || field === "extra_double_reference_sides")
            && typeof left === "string" && typeof right === "string") {
            try {
                return canonical(JSON.parse(left)) === canonical(JSON.parse(right));
            } catch (error) {
                return false;
            }
        }
        return canonical(left ?? null) === canonical(right ?? null);
    }

    async function readSelected(repository, identity, record) {
        const result = await repository.read(identity);
        if (result?.ok !== true) fail("storage_unavailable", "The selected local draft could not be verified");
        const selected = result.value;
        if (!selected || selected.draft_id !== record?.draft_id
            || selected.recovery_revision !== record.recovery_revision
            || selected.payload_hash !== record.payload_hash
            || (selected.official_save_attempted_at || null) !== (record.official_save_attempted_at || null)) {
            fail("stale_revision", "The local edit draft changed in another tab");
        }
        return selected;
    }

    function assertCurrentServerDocument(serverDoc, identity) {
        const serverModified = String(serverDoc && serverDoc.modified || "").trim();
        if (!serverDoc || serverDoc.doctype !== "Door Cutting Order"
            || String(serverDoc.name || "") !== String(identity.target_name || "")
            || !serverModified) {
            fail("version_check_unavailable", "The current server DCO version could not be verified");
        }
        return serverModified;
    }

    async function discover(repository, identity) {
        if (!repository || typeof repository.discover !== "function") {
            return { ok: false, error: { code: "storage_unavailable", message: "Recovery storage is unavailable" } };
        }
        return repository.discover({
            site: identity.site,
            user: identity.user,
            target_doctype: "Door Cutting Order",
            target_name: identity.target_name,
            mode: "EDIT",
        });
    }

    async function restore(record, options = {}) {
        const repository = options.repository;
        const identity = options.identity;
        const modified = options.modified;
        if (!repository || typeof repository.read !== "function") {
            fail("storage_unavailable", "Recovery storage is unavailable");
        }
        if (typeof options.isCurrent !== "function" || !options.isCurrent()) {
            fail("stale_document", "The DCO form changed before this edit draft could be restored");
        }
        if (typeof options.isClean !== "function" || !options.isClean()) {
            fail("dirty_document", "Save or discard current DCO changes before restoring a local draft");
        }
        let selected = await readSelected(repository, identity, record);
        if (!options.isCurrent()) fail("stale_document", "The DCO form changed during local draft verification");
        if (!options.isClean()) {
            fail("dirty_document", "Save or discard current DCO changes before restoring a local draft");
        }
        const dco = validateRecord(selected, identity);

        if (typeof options.fetchServerDocument !== "function") {
            fail("version_check_unavailable", "The current server DCO version could not be verified");
        }
        if (!options.isSessionGenerationCurrent || options.isSessionGenerationCurrent() !== true) {
            fail("stale_session", "The DCO edit session changed before server version verification");
        }
        let serverDoc;
        try {
            serverDoc = await options.fetchServerDocument();
        } catch (error) {
            if (error instanceof EditRecoveryError) throw error;
            fail("version_check_unavailable", "The current server DCO version could not be verified");
        }
        if (!options.isCurrent()) fail("stale_document", "The DCO form changed during server version verification");
        if (options.isSessionGenerationCurrent() !== true) {
            fail("stale_session", "The DCO edit session changed during server version verification");
        }
        if (typeof options.isClean !== "function" || options.isClean() !== true) {
            fail("dirty_document", "The DCO changed while its server version was being checked");
        }
        if (!options.canEdit || options.canEdit() !== true) {
            fail("permission_denied", "Current DCO edit permission is required to restore this draft");
        }
        const serverModified = assertCurrentServerDocument(serverDoc, identity);
        const loadedModified = typeof options.currentModified === "function"
            ? String(options.currentModified() || "")
            : String(modified || "");
        // The open form must carry the current official modified token before the
        // draft is applied, so a later explicit Save is checked against that
        // version rather than the older token stored on the local draft.
        if (loadedModified !== serverModified) {
            if (typeof options.adoptOfficialDocument !== "function"
                || options.adoptOfficialDocument(serverDoc) !== true) {
                fail("stale_document", "The loaded order could not be aligned to the current server version");
            }
            if (!options.isCurrent()) {
                fail("stale_document", "The DCO form changed while aligning it to the current server version");
            }
            if (options.isSessionGenerationCurrent() !== true) {
                fail("stale_session", "The DCO edit session changed while aligning it to the current server version");
            }
            if (typeof options.isClean !== "function" || options.isClean() !== true) {
                fail("dirty_document", "The DCO changed while its server version was being checked");
            }
            const alignedModified = typeof options.currentModified === "function"
                ? String(options.currentModified() || "")
                : String(options.doc && options.doc.modified || "");
            if (alignedModified !== serverModified) {
                fail("stale_document", "The loaded order could not be aligned to the current server version");
            }
        }
        const patch = buildAllowlistedPatch(options.doc, dco);

        if (!options.isCurrent()) fail("stale_document", "The DCO form changed before the edit session could start");
        const reusingSession = typeof options.reuseSession === "function" && options.reuseSession() === true;
        if (!reusingSession && (!options.canStart || options.canStart() !== true)) {
            fail("session_unavailable", "The current DCO edit session cannot be started");
        }
        if (typeof options.startEdit !== "function" || await options.startEdit() !== true) {
            fail("session_unavailable", "The current DCO edit session could not be started");
        }

        if (!options.isCurrent()) fail("stale_document", "The DCO form changed while the edit session was starting");
        if (typeof options.isSessionCurrent !== "function" || options.isSessionCurrent() !== true) {
            fail("session_unavailable", "The DCO edit session no longer owns this form");
        }
        if (!options.canEdit || options.canEdit() !== true) {
            fail("permission_denied", "DCO edit permission changed before this draft could be applied");
        }
        selected = await readSelected(repository, identity, selected);
        if (!options.isCurrent() || !options.isSessionCurrent() || !options.isClean()) {
            fail("stale_session", "The form or edit session changed before hydration");
        }
        if (typeof options.apply !== "function") fail("restore_unavailable", "DCO edit restore is unavailable");
        await options.apply(patch, selected);
        return Object.freeze({
            draft_id: String(selected.draft_id),
            recovery_revision: Number(selected.recovery_revision),
            piece_count: patch.pieces.length,
        });
    }

    root.EditRecovery = Object.freeze({
        EditRecoveryError,
        validateRecord,
        buildAllowlistedPatch,
        inputsMatch,
        valuesMatch,
        readSelected,
        discover,
        restore,
    });
})();
