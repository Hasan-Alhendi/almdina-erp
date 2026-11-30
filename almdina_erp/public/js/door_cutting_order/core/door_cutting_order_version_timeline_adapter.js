(() => {
    "use strict";

    /**
     * Door Cutting Order — Version Timeline Presentation Adapter (Phase 1).
     *
     * Presentation only: rewrites how `pieces` diffs render inside the existing
     * Form Timeline. Does not write Version rows, touch Frappe core, or own
     * comments/communications/assignments.
     */
    const DOCTYPE = "Door Cutting Order";
    const CHILD_DOCTYPE = "Door Cutting Order Detail";
    const PIECES_TABLE = "pieces";
    const BIND_FLAG = "_dcoPieceVersionAdapterBound";
    const REFRESH_GUARD = "_dcoPieceVersionAdapterRefreshing";

    const USER_DIMENSION_FIELDS = Object.freeze(["width_cm", "length_cm"]);
    const USER_DATA_FIELDS = Object.freeze(["qty", "piece_type", "allow_rotation", "notes"]);
    const USER_EDGE_TOGGLE_FIELDS = Object.freeze([
        "edge_long_right",
        "edge_long_left",
        "edge_width_top",
        "edge_width_bottom",
        "edge_break",
        "edge_break_only",
    ]);
    const USER_FIELDS = Object.freeze([
        ...USER_DIMENSION_FIELDS,
        ...USER_DATA_FIELDS,
        ...USER_EDGE_TOGGLE_FIELDS,
        "extra_double",
        "extra_liner",
        "extra_back_groove",
        "extra_recessed_handle_cutout",
        "extra_full_door_double",
    ]);
    const DERIVED_FIELDS = Object.freeze([
        "cut_width_cm",
        "cut_length_cm",
        "cut_size_label",
        "area_m2",
        "edge_meters",
        "edge_long_meters",
        "edge_width_meters",
        "edge_break_meters",
        "edge_break_length_cm",
        "edge_long_thickness_mm",
        "edge_width_thickness_mm",
        "edge_thickness_mm",
    ]);

    const FIELD_LABEL_KEYS = Object.freeze({
        width_cm: "Finished Width (CM)",
        length_cm: "Finished Length (CM)",
        qty: "Quantity",
        piece_type: "Piece Type",
        allow_rotation: "Allow Rotation",
        notes: "Notes",
        cut_width_cm: "Cut Width (CM)",
        cut_length_cm: "Cut Length (CM)",
        cut_size_label: "Cut Size (CM)",
        area_m2: "Area M2",
        edge_meters: "Edge Meters",
        edge_long_right: "Edge Long Right",
        edge_long_left: "Edge Long Left",
        edge_width_top: "Edge Width Top",
        edge_width_bottom: "Edge Width Bottom",
    });

    const PIECE_TYPE_LABELS = Object.freeze({
        Regular: "Regular",
        "Clipped Corner": "Clipped Corner",
        "L-Shaped Corner": "L-Shaped Corner",
        Special: "Special",
        Glass: "Glass",
    });

    function translate(message, replace, context) {
        if (typeof window !== "undefined" && typeof window.__ === "function") {
            return window.__(message, replace, context);
        }
        if (typeof __ === "function") {
            return __(message, replace, context);
        }
        let out = String(message || "");
        (replace || []).forEach((value, index) => {
            out = out.replace(new RegExp(`\\{${index}\\}`, "g"), String(value));
        });
        return out;
    }

    function escapeHtml(value) {
        const utils = window.frappe && window.frappe.utils;
        if (utils && typeof utils.escape_html === "function") {
            return utils.escape_html(cstr(value));
        }
        return cstr(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function cstr(value) {
        if (value === null || value === undefined) return "";
        return String(value);
    }

    function cint(value) {
        const n = parseInt(value, 10);
        return Number.isFinite(n) ? n : null;
    }

    function isBlank(value) {
        return value === null || value === undefined || value === "";
    }

    function formatDisplayValue(fieldname, value) {
        if (isBlank(value)) return '""';
        if (fieldname === "piece_type") {
            const key = PIECE_TYPE_LABELS[value] || value;
            return translate(key, null, CHILD_DOCTYPE);
        }
        if (fieldname === "allow_rotation" || fieldname.startsWith("edge_") || fieldname.startsWith("extra_")) {
            if (value === 1 || value === "1" || value === true) return translate("Yes");
            if (value === 0 || value === "0" || value === false) return translate("No");
        }
        return cstr(value);
    }

    function fieldLabel(fieldname) {
        const key = FIELD_LABEL_KEYS[fieldname] || fieldname;
        return translate(key, null, CHILD_DOCTYPE);
    }

    function canShowChildField(frm, fieldname) {
        if (!frm) return true;
        const frappe = window.frappe;
        if (!(frappe && frappe.meta && typeof frappe.meta.get_docfield === "function")) {
            return true;
        }
        const df = frappe.meta.get_docfield(CHILD_DOCTYPE, fieldname, frm.docname);
        if (!df) return false;
        if (df.hidden && !df.show_on_timeline) return false;
        if (!(frappe.perm && typeof frappe.perm.get_field_display_status === "function")) {
            return !df.hidden || !!df.show_on_timeline;
        }
        const status = frappe.perm.get_field_display_status(df, null, frm.perm);
        return status === "Read" || status === "Write" || (df.hidden && df.show_on_timeline);
    }

    function parseVersionData(versionDoc) {
        if (!versionDoc || !versionDoc.data) return null;
        if (typeof versionDoc.data === "object") return versionDoc.data;
        try {
            return JSON.parse(versionDoc.data);
        } catch (error) {
            return null;
        }
    }

    function cloneData(data) {
        return JSON.parse(JSON.stringify(data || {}));
    }

    function stripPiecesFromData(data) {
        const copy = cloneData(data);
        const keepOther = (entry) => !(Array.isArray(entry) && entry[0] === PIECES_TABLE);
        if (Array.isArray(copy.row_changed)) {
            copy.row_changed = copy.row_changed.filter(keepOther);
        }
        if (Array.isArray(copy.added)) {
            copy.added = copy.added.filter(keepOther);
        }
        if (Array.isArray(copy.removed)) {
            copy.removed = copy.removed.filter(keepOther);
        }
        return copy;
    }

    function dataHasVisibleDiff(data) {
        if (!data) return false;
        if ((data.changed || []).length) return true;
        if ((data.row_changed || []).length) return true;
        if ((data.added || []).length) return true;
        if ((data.removed || []).length) return true;
        if (data.comment || data.created_by) return true;
        return false;
    }

    function pieceNoFromChangeList(changes) {
        const hit = (changes || []).find((item) => item && item[0] === "piece_no");
        if (!hit) return null;
        const preferred = !isBlank(hit[2]) ? hit[2] : hit[1];
        return cint(preferred);
    }

    function lookupCurrentPieceNo(frm, rowName) {
        if (!rowName || !(frm && frm.doc && Array.isArray(frm.doc.pieces))) return null;
        const row = frm.doc.pieces.find((piece) => piece && piece.name === rowName);
        if (!row || isBlank(row.piece_no)) return null;
        return cint(row.piece_no);
    }

    /**
     * Resolve a display identity without inventing piece numbers.
     * Prefer event/dict piece_no, then current-doc match by stable row name.
     */
    function resolvePieceIdentity(options) {
        const fromEvent = cint(options.pieceNo);
        if (fromEvent !== null) {
            return { kind: "piece_no", value: fromEvent };
        }
        const fromCurrent = lookupCurrentPieceNo(options.frm, options.rowName);
        if (fromCurrent !== null) {
            return { kind: "piece_no", value: fromCurrent };
        }
        const rowNumber = cint(options.rowIndex);
        if (rowNumber !== null) {
            return { kind: "row", value: rowNumber + 1 };
        }
        return { kind: "unknown", value: null };
    }

    function identityLabel(identity) {
        if (identity.kind === "piece_no") {
            return translate("door piece no. {0}", [identity.value]);
        }
        if (identity.kind === "row") {
            return translate(
                "the piece in table row {0} (row order, not the original piece number)",
                [identity.value]
            );
        }
        return translate("a door piece");
    }

    function classifyField(fieldname) {
        if (USER_DIMENSION_FIELDS.includes(fieldname)) return "dimension";
        if (USER_FIELDS.includes(fieldname)) return "user";
        if (DERIVED_FIELDS.includes(fieldname)) return "derived";
        if (/(_usd|_rate|cost|price)/i.test(fieldname)) return "financial";
        return "other";
    }

    function changeLine(fieldname, oldValue, newValue) {
        const label = escapeHtml(fieldLabel(fieldname));
        const oldText = escapeHtml(formatDisplayValue(fieldname, oldValue));
        const newText = escapeHtml(formatDisplayValue(fieldname, newValue));
        if (fieldname === "width_cm" || fieldname === "length_cm") {
            return translate("{0}: {1} ← {2} cm", [label, oldText, newText]);
        }
        if (fieldname === "cut_width_cm" || fieldname === "cut_length_cm") {
            return translate("{0}: {1} ← {2} cm", [label, oldText, newText]);
        }
        if (fieldname === "qty") {
            return translate("{0}: {1} ← {2}", [label, oldText, newText]);
        }
        return translate("{0}: {1} ← {2}", [label, oldText, newText]);
    }

    function partitionChanges(frm, changes) {
        const user = [];
        const derived = [];
        const other = [];
        (changes || []).forEach((item) => {
            if (!item || !item[0] || item[0] === "piece_no") return;
            const fieldname = item[0];
            if (!canShowChildField(frm, fieldname)) return;
            if (cstr(item[1]) === cstr(item[2])) return;
            const bucket = classifyField(fieldname);
            if (bucket === "financial" && !canShowChildField(frm, fieldname)) return;
            const line = changeLine(fieldname, item[1], item[2]);
            if (bucket === "dimension" || bucket === "user") user.push({ fieldname, line, bucket });
            else if (bucket === "derived") derived.push({ fieldname, line, bucket });
            else if (bucket === "financial") {
                // Still gated by canShowChildField above.
                other.push({ fieldname, line, bucket });
            } else other.push({ fieldname, line, bucket });
        });
        return { user, derived, other };
    }

    function titleForUserChanges(userChanges, identityText) {
        const hasDimension = userChanges.some((item) => item.bucket === "dimension");
        if (hasDimension) {
            return translate("Updated dimensions for {0}", [identityText]);
        }
        return translate("Updated data for {0}", [identityText]);
    }

    function renderLines(lines) {
        if (!lines.length) return "";
        return `<ul class="dco-version-piece-activity__list">${lines
            .map((line) => `<li>${line}</li>`)
            .join("")}</ul>`;
    }

    function renderPieceEditBlock(frm, rowEntry, owner) {
        // row_changed tuple: [table, row_index, row_name, [[field, old, new], ...]]
        const rowIndex = rowEntry[1];
        const rowName = rowEntry[2];
        const changes = rowEntry[3] || [];
        const identity = resolvePieceIdentity({
            pieceNo: pieceNoFromChangeList(changes),
            rowName,
            rowIndex,
            frm,
        });
        const parts = partitionChanges(frm, changes);
        if (!parts.user.length && !parts.derived.length && !parts.other.length) {
            return null;
        }
        const identityText = escapeHtml(identityLabel(identity));
        const hasDimension = parts.user.some((item) => item.bucket === "dimension");
        const title = parts.user.length
            ? titleForUserChanges(parts.user, identityText)
            : translate("Related calculated updates for {0}", [identityText]);
        const titleSelf = parts.user.length
            ? (hasDimension
                ? translate("You updated dimensions for {0}", [identityText])
                : translate("You updated data for {0}", [identityText]))
            : translate("You saved related calculated updates for {0}", [identityText]);
        const titleOther = parts.user.length
            ? (hasDimension
                ? translate("{0} updated dimensions for {1}", [userLink(owner), identityText])
                : translate("{0} updated data for {1}", [userLink(owner), identityText]))
            : translate("{0} saved related calculated updates for {1}", [userLink(owner), identityText]);
        const sections = [];
        if (parts.user.length) {
            sections.push(renderLines(parts.user.map((item) => item.line)));
        }
        if (parts.derived.length) {
            sections.push(
                `<div class="dco-version-piece-activity__related">${escapeHtml(
                    translate("Related calculated results")
                )}</div>`
            );
            sections.push(renderLines(parts.derived.map((item) => item.line)));
        }
        if (parts.other.length) {
            sections.push(renderLines(parts.other.map((item) => item.line)));
        }
        const detailsHtml = sections.join("");
        return {
            identity,
            title,
            titleSelf,
            titleOther,
            detailsHtml,
            html: `<div class="dco-version-piece-activity__piece"><div class="dco-version-piece-activity__subtitle">${title}</div>${detailsHtml}</div>`,
        };
    }

    function sizeSummary(row) {
        if (!row) return null;
        const width = row.width_cm;
        const length = row.length_cm;
        if (isBlank(width) && isBlank(length)) return null;
        // Door convention in activity copy: length × width.
        return translate("{0} × {1} cm", [
            escapeHtml(formatDisplayValue("length_cm", length)),
            escapeHtml(formatDisplayValue("width_cm", width)),
        ]);
    }

    function renderAddedBlock(frm, row) {
        const identity = resolvePieceIdentity({
            pieceNo: row && row.piece_no,
            rowName: row && row.name,
            frm,
        });
        const lines = [];
        const size = sizeSummary(row);
        if (size && canShowChildField(frm, "width_cm") && canShowChildField(frm, "length_cm")) {
            lines.push(`${escapeHtml(translate("Size"))}: ${size}`);
        }
        if (!isBlank(row && row.qty) && canShowChildField(frm, "qty")) {
            lines.push(
                `${escapeHtml(fieldLabel("qty"))}: ${escapeHtml(formatDisplayValue("qty", row.qty))}`
            );
        }
        if (!isBlank(row && row.piece_type) && canShowChildField(frm, "piece_type")) {
            lines.push(
                `${escapeHtml(fieldLabel("piece_type"))}: ${escapeHtml(
                    formatDisplayValue("piece_type", row.piece_type)
                )}`
            );
        }
        const title = translate("Added {0}", [escapeHtml(identityLabel(identity))]);
        return `<div class="dco-version-piece-activity__piece"><div class="dco-version-piece-activity__subtitle">${title}</div>${renderLines(
            lines
        )}</div>`;
    }

    function renderRemovedBlock(frm, row) {
        // Never resolve deleted piece_no from the live document.
        const identity = resolvePieceIdentity({
            pieceNo: row && row.piece_no,
            rowName: null,
            frm: null,
        });
        const lines = [];
        const size = sizeSummary(row);
        if (size && canShowChildField(frm, "width_cm") && canShowChildField(frm, "length_cm")) {
            lines.push(`${escapeHtml(translate("Previous size"))}: ${size}`);
        }
        if (!isBlank(row && row.qty) && canShowChildField(frm, "qty")) {
            lines.push(
                `${escapeHtml(fieldLabel("qty"))}: ${escapeHtml(formatDisplayValue("qty", row.qty))}`
            );
        }
        const title = translate("Removed {0}", [escapeHtml(identityLabel(identity))]);
        return `<div class="dco-version-piece-activity__piece"><div class="dco-version-piece-activity__subtitle">${title}</div>${renderLines(
            lines
        )}</div>`;
    }

    function userLink(user) {
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.get_form_link === "function") {
            const info = (frappe.user_info && frappe.user_info(user)) || {};
            const label = escapeHtml(info.fullname || user || "");
            return frappe.utils.get_form_link("User", user, true, label);
        }
        return escapeHtml(user || "");
    }

    function isCurrentUser(user) {
        const frappe = window.frappe;
        if (frappe && frappe.utils && typeof frappe.utils.is_current_user === "function") {
            return frappe.utils.is_current_user(user);
        }
        return false;
    }

    function wrapUserMessage(owner, selfText, otherText) {
        return isCurrentUser(owner) ? selfText : otherText;
    }

    function linkVersion(versionDoc, html) {
        const frappe = window.frappe;
        if (!(frappe && frappe.utils && typeof frappe.utils.get_form_link === "function")) {
            return html;
        }
        // Keep structured HTML clickable via a version-prefixed wrapper text node.
        const prefix = frappe.utils.get_form_link(
            "Version",
            versionDoc.name,
            true,
            translate("Version")
        );
        return `${prefix}: ${html}`;
    }

    function buildPieceActivityHtml(versionDoc, frm, data) {
        // `pieces` may be schema-hidden while child diffs remain visible in Frappe's
        // default row_changed path. Do not drop the whole adapter on table.hidden.
        const editBlocks = [];
        (data.row_changed || []).forEach((entry) => {
            if (!entry || entry[0] !== PIECES_TABLE) return;
            const block = renderPieceEditBlock(frm, entry, versionDoc.owner);
            if (block) editBlocks.push(block);
        });
        const addedBlocks = (data.added || [])
            .filter((entry) => entry && entry[0] === PIECES_TABLE)
            .map((entry) => renderAddedBlock(frm, entry[1]))
            .filter(Boolean);
        const removedBlocks = (data.removed || [])
            .filter((entry) => entry && entry[0] === PIECES_TABLE)
            .map((entry) => renderRemovedBlock(frm, entry[1]))
            .filter(Boolean);

        if (!editBlocks.length && !addedBlocks.length && !removedBlocks.length) {
            return null;
        }

        const editCount = editBlocks.length;
        const onlyEdits = editCount && !addedBlocks.length && !removedBlocks.length;
        let heading;
        let bodyBlocks;

        if (onlyEdits && editCount === 1) {
            // Promote the single piece title; keep details under it.
            heading = wrapUserMessage(
                versionDoc.owner,
                editBlocks[0].titleSelf || editBlocks[0].title,
                editBlocks[0].titleOther || editBlocks[0].title
            );
            bodyBlocks = [editBlocks[0].detailsHtml];
        } else if (onlyEdits && editCount > 1) {
            heading = wrapUserMessage(
                versionDoc.owner,
                translate("You updated data for {0} door pieces", [editCount]),
                translate("{0} updated data for {1} door pieces", [userLink(versionDoc.owner), editCount])
            );
            bodyBlocks = editBlocks.map((block) => block.html);
        } else if (addedBlocks.length && !editCount && !removedBlocks.length) {
            heading = wrapUserMessage(
                versionDoc.owner,
                translate("You added door piece(s)"),
                translate("{0} added door piece(s)", [userLink(versionDoc.owner)])
            );
            bodyBlocks = addedBlocks;
        } else if (removedBlocks.length && !editCount && !addedBlocks.length) {
            heading = wrapUserMessage(
                versionDoc.owner,
                translate("You removed door piece(s)"),
                translate("{0} removed door piece(s)", [userLink(versionDoc.owner)])
            );
            bodyBlocks = removedBlocks;
        } else {
            heading = wrapUserMessage(
                versionDoc.owner,
                translate("You updated door pieces"),
                translate("{0} updated door pieces", [userLink(versionDoc.owner)])
            );
            bodyBlocks = [
                ...editBlocks.map((block) => block.html),
                ...addedBlocks,
                ...removedBlocks,
            ];
        }

        const html = `<div class="dco-version-piece-activity"><div class="dco-version-piece-activity__heading">${heading}</div>${bodyBlocks.join(
            ""
        )}</div>`;
        return linkVersion(versionDoc, html);
    }

    function buildPieceContentsForVersion(versionDoc, frm) {
        const data = parseVersionData(versionDoc);
        if (!data) return [];
        const html = buildPieceActivityHtml(versionDoc, frm, data);
        return html ? [html] : [];
    }

    function augmentVersionTimeline(timeline, originalFn) {
        if (!timeline || typeof originalFn !== "function") {
            return typeof originalFn === "function" ? originalFn() : [];
        }
        const frm = timeline.frm;
        const versions = (timeline.doc_info && timeline.doc_info.versions) || [];
        if (!(frm && frm.doctype === DOCTYPE) || !versions.length) {
            return originalFn();
        }

        const pieceItems = [];
        const filteredVersions = versions.map((version) => {
            const data = parseVersionData(version);
            if (!data) return version;
            const pieceContents = buildPieceContentsForVersion(version, frm);
            pieceContents.forEach((content) => {
                pieceItems.push({
                    creation: version.creation,
                    content,
                });
            });
            const stripped = stripPiecesFromData(data);
            if (!dataHasVisibleDiff(stripped)) {
                // Keep a stub version object so original builder can no-op safely.
                return Object.assign({}, version, {
                    data: JSON.stringify({
                        changed: [],
                        added: [],
                        removed: [],
                        row_changed: [],
                    }),
                });
            }
            return Object.assign({}, version, { data: JSON.stringify(stripped) });
        });

        const docInfo = timeline.doc_info;
        const previous = docInfo.versions;
        let baseItems = [];
        docInfo.versions = filteredVersions;
        try {
            baseItems = originalFn() || [];
        } finally {
            docInfo.versions = previous;
        }

        // Same-creation items stay distinct; FormTimeline sorts by creation.
        return baseItems.concat(pieceItems);
    }

    function mount(frm) {
        if (!frm || frm.doctype !== DOCTYPE) return false;
        const timeline = frm.timeline;
        if (!timeline || typeof timeline.get_version_timeline_contents !== "function") {
            return false;
        }
        if (timeline[BIND_FLAG]) return true;

        const original = timeline.get_version_timeline_contents.bind(timeline);
        timeline.get_version_timeline_contents = function dcoPieceVersionTimelineContents() {
            return augmentVersionTimeline(this, original);
        };
        timeline[BIND_FLAG] = true;

        if (typeof timeline.refresh === "function" && !frm[REFRESH_GUARD]) {
            frm[REFRESH_GUARD] = true;
            try {
                timeline.refresh();
            } finally {
                frm[REFRESH_GUARD] = false;
            }
        }
        return true;
    }

    function isMounted(frm) {
        return Boolean(frm && frm.timeline && frm.timeline[BIND_FLAG]);
    }

    const api = Object.freeze({
        DOCTYPE,
        CHILD_DOCTYPE,
        PIECES_TABLE,
        USER_FIELDS,
        DERIVED_FIELDS,
        parseVersionData,
        stripPiecesFromData,
        resolvePieceIdentity,
        buildPieceContentsForVersion,
        buildPieceActivityHtml,
        augmentVersionTimeline,
        mount,
        isMounted,
        escapeHtml,
        canShowChildField,
    });

    window.AlmdinaDcoVersionTimelineAdapter = api;

    frappe.ui.form.on(DOCTYPE, {
        onload_post_render(frm) {
            mount(frm);
        },
        refresh(frm) {
            mount(frm);
        },
        timeline_refresh(frm) {
            // Footer may rebuild the timeline instance; remount without forcing a loop.
            if (frm && frm.timeline && !frm.timeline[BIND_FLAG]) {
                mount(frm);
            }
        },
    });
})();
