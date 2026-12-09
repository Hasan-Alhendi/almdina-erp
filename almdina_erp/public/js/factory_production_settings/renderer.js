(() => {
    "use strict";

    if (window.AlmdinaFactoryProductionSettingsRenderer) return;

    function create(options = {}) {
        const $body = options.$body;
        const esc = options.escapeHtml;
        const translate = options.translate;
        if (!$body || typeof esc !== "function" || typeof translate !== "function") {
            throw new Error("Production Settings renderer dependencies are unavailable");
        }
        const t = (message, replacements) => replacements ? translate(message, replacements) : translate(message);

        function uiDirection() {
            const locale = window.AlmdinaLocale;
            if (locale && typeof locale.direction === "function") {
                const value = locale.direction();
                if (value === "ltr" || value === "rtl") return value;
            }
            const root = typeof document !== "undefined" ? document.documentElement : null;
            const dir = root && root.getAttribute("dir");
            return dir === "ltr" ? "ltr" : "rtl";
        }


        function uiButton(options) {
            const ui = window.AlmdinaUi;
            if (!ui || typeof ui.button !== "function") {
                throw new Error("AlmdinaUi.button is required for Production Settings rendering");
            }
            return ui.button(options);
        }

        function uiBadge(options) {
            const ui = window.AlmdinaUi;
            if (!ui || typeof ui.badge !== "function") {
                throw new Error("AlmdinaUi.badge is required for Production Settings rendering");
            }
            return ui.badge(options);
        }

        function multiline(value) {
            return esc(value || "—").replace(/\r?\n/g, "<br>");
        }

        function renderLoading() {
            $body.html(`
                <div class="aps-loading" dir="${uiDirection()}" role="status" aria-live="polite">
                    <span class="aps-loading-dot" aria-hidden="true"></span>
                    <div><strong>${t("Loading factory settings")}</strong><span>${t("Preparing current values and permissions...")}</span></div>
                </div>
            `);
        }

        function renderError(message) {
            $body.html(`
                <div class="aps-error" dir="${uiDirection()}" role="alert">
                    <span class="aps-error-icon" aria-hidden="true">!</span>
                    <div><strong>${t("Could not load factory settings")}</strong><span>${esc(message || t("Could not load factory settings."))}</span></div>
                </div>
            `);
        }

        function statusTone(value) {
            const normalized = String(value ?? "").trim();
            if (normalized === t("Allowed") || normalized === "مسموح") return "success";
            if (normalized === t("Denied") || normalized === "غير مسموح") return "danger";
            return "";
        }

        function needsLtrIsolate(value) {
            const text = String(value || "").trim();
            if (!text || text === "—") return false;
            if (/[\u0600-\u06FF]/.test(text)) return false;
            return /\d/.test(text);
        }

        function rowHtml(row) {
            const tone = row.multiline ? "" : statusTone(row.value);
            const isolate = !tone && !row.multiline && needsLtrIsolate(row.value);
            const value = row.multiline
                ? multiline(row.value)
                : (
                    tone
                        ? uiBadge({
                            label: row.value,
                            tone,
                            className: `aps-status-pill ${tone === "success" ? "is-allowed" : "is-denied"}`,
                        })
                        : esc(row.value)
                );
            return `
                <div class="aps-value ${row.multiline ? "is-multiline" : ""}${tone ? " has-status" : ""}">
                    <span class="aps-value-label">${esc(row.label)}</span>
                    <b class="aps-value-data${isolate ? " aps-ltr-value" : ""}"${isolate ? ' dir="ltr"' : ""}>${value}</b>
                </div>
            `;
        }

        function tabButton(id, label, activeTab) {
            const selected = activeTab === id;
            return `
                <button
                    type="button"
                    class="aps-tab${selected ? " is-active" : ""}"
                    role="tab"
                    data-aps-tab="${esc(id)}"
                    aria-selected="${selected ? "true" : "false"}"
                    tabindex="${selected ? "0" : "-1"}"
                >${esc(label)}</button>
            `;
        }

        function operationDefaultsMarkup(panel) {
            const rows = Array.isArray(panel.operationDefaults) ? panel.operationDefaults : [];
            const editable = Boolean(panel.defaultsEditable);
            const disabled = editable ? "" : " disabled";
            const profiles = Array.isArray(panel.profiles) ? panel.profiles : [];
            const last = Math.max(0, rows.length - 1);
            const body = rows.map((row, index) => {
                const source = String(row.source_key || "");
                const selected = String(row.profile_id || "");
                const options = [`<option value="">${esc(t("No default profile"))}</option>`]
                    .concat(profiles.filter(profile => profile && profile.enabled !== false && profile.enabled !== 0).map(profile => {
                        const id = String(profile.profile_id || profile.name || "");
                        if (!id) return "";
                        const label = String(profile.name || profile.profile_id || id);
                        return `<option value="${esc(id)}"${id === selected ? " selected" : ""}>${esc(label)}</option>`;
                    }))
                    .join("");
                return `<li class="aps-operation-default" data-operation-default data-source-key="${esc(source)}">
                    <span class="aps-operation-default__order">${index + 1}</span>
                    <span class="aps-operation-default__source">${esc(row.source_label || source)}</span>
                    <label class="aps-operation-default__name"><span class="aps-operation-default__label">${esc(t("Default operation name"))}</span>
                        <input class="form-control" data-default-name value="${esc(row.default_name || "")}"${disabled}>
                    </label>
                    <label class="aps-operation-default__profile"><span class="aps-operation-default__label">${esc(t("Default machining profile"))}</span>
                        <select class="form-control" data-default-profile${disabled}>${options}</select>
                    </label>
                    <span class="aps-operation-default__moves">
                        <button type="button" class="btn btn-default btn-xs" data-operation-default-move="earlier" data-source-key="${esc(source)}" title="${esc(t("Move earlier"))}" aria-label="${esc(t("Move earlier"))}"${editable && index > 0 ? "" : " disabled"}>↑</button>
                        <button type="button" class="btn btn-default btn-xs" data-operation-default-move="later" data-source-key="${esc(source)}" title="${esc(t("Move later"))}" aria-label="${esc(t("Move later"))}"${editable && index < last ? "" : " disabled"}>↓</button>
                    </span>
                </li>`;
            }).join("");
            const save = editable ? uiButton({
                label: t("Save settings"),
                variant: "primary",
                className: "aps-operation-defaults-save",
                attrs: { "data-save-operation-defaults": "1" },
            }) : "";
            const machines = (Array.isArray(panel.machines) ? panel.machines : []).filter(machine => machine && machine.enabled);
            const selectedMachine = String(panel.defaultMachine || "");
            const selected = machines.find(machine => machine.name === selectedMachine);
            const machineSize = selected
                ? `${Number(selected.width_cm)} × ${Number(selected.length_cm)} cm`
                : "";
            const machineOptions = [`<option value="">${esc(t("No default machine"))}</option>`]
                .concat(machines.map(machine => `<option value="${esc(machine.name)}"${machine.name === selectedMachine ? " selected" : ""}>${esc(machine.machine_name || machine.name)}</option>`))
                .join("");
            const machineField = `<div class="aps-operation-defaults__machine">
                <label class="aps-operation-defaults__machine-field">
                    <span>${esc(t("Default machine"))}</span>
                    <select class="form-control" data-default-machine ${editable ? "" : "disabled"}>${machineOptions}</select>
                </label>
                <p class="aps-operation-defaults__machine-size" data-default-machine-size>${machineSize ? `${esc(t("Machine size"))}: ${esc(machineSize)}` : ""}</p>
            </div>`;
            const head = rows.length ? `<li class="aps-operation-defaults__head" aria-hidden="true">
                    <span class="aps-operation-default__order"></span>
                    <span>${esc(t("Vector Source"))}</span>
                    <span>${esc(t("Default operation name"))}</span>
                    <span>${esc(t("Default machining profile"))}</span>
                    <span>${esc(t("Sequence"))}</span>
                </li>` : "";
            return `<article class="aps-section ${editable ? "is-editable" : "is-readonly"}" data-section="cnc_operation_defaults">
                <div class="aps-section-head">
                    <div class="aps-section-copy">
                        <span class="aps-section-accent" aria-hidden="true"></span>
                        <div class="aps-section-titles">
                            <span class="aps-section-kicker">${t("Operational files")}</span>
                            <h3>${t("Default operational file settings")}</h3>
                        </div>
                    </div>
                    <div class="aps-section-tools">${save}</div>
                </div>
                ${machineField}
                <ol class="aps-operation-defaults">${head}${body}</ol>
                ${editable ? "" : `<p class="aps-readonly-note">${t("You can use these defaults when preparing a sheet. Editing them needs the operational-file defaults permission.")}</p>`}
            </article>`;
        }

        function operationalFilesPanel(model) {
            const panel = model.operationalFiles || {};
            const count = Number(panel.presetCount || 0);
            const machineCount = Number(panel.machineCount || 0);
            const actions = [
                uiButton({
                    label: t("Manage tool presets"),
                    variant: "primary",
                    className: "aps-cnc-preset-manage",
                }),
                panel.editable
                    ? uiButton({
                        label: t("Add a tool preset"),
                        variant: "secondary",
                        className: "aps-cnc-preset-add",
                    })
                    : "",
            ].filter(Boolean).join("");
            const machineActions = [
                uiButton({
                    label: t("Manage CNC machines"),
                    variant: "primary",
                    className: "aps-cnc-machine-manage",
                }),
                panel.editable
                    ? uiButton({
                        label: t("Add a CNC machine"),
                        variant: "secondary",
                        className: "aps-cnc-machine-add",
                    })
                    : "",
            ].filter(Boolean).join("");
            return `
                <article class="aps-section is-editable" data-section="operational_files">
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("Operational files")}</span>
                                <h3>${t("CNC tool presets")}</h3>
                                <div class="aps-section-desc">${t("Open the standard CNC Tool Preset list to add, edit, or delete tools. Final depth belongs to a machining profile, not to the tool.")}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools aps-cnc-presets__actions">${actions}</div>
                    </div>
                    <div class="aps-cnc-presets">
                        <p class="aps-cnc-presets__empty">${count
                            ? t("{0} saved tool presets are available in Desk.", [count])
                            : t("No CNC tool presets have been created yet.")}</p>
                        ${panel.editable ? "" : `<p class="aps-readonly-note">${t("A factory settings manager must create the tool presets.")}</p>`}
                    </div>
                </article>
                <article class="aps-section is-editable" data-section="cnc_machines">
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("Operational files")}</span>
                                <h3>${t("CNC Machines")}</h3>
                                <div class="aps-section-desc">${t("Register each CNC machine by name, bed width (X), and bed length (Y). Choose a corner work zero, the width stop side, and the length stop side. The stop gap is calculated from the full board. Sheet geometry stays bottom-left, with X to the right and Y upward.")}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools aps-cnc-presets__actions">${machineActions}</div>
                    </div>
                    <div class="aps-cnc-presets">
                        <p class="aps-cnc-presets__empty">${machineCount
                            ? t("{0} CNC machines are available in Desk.", [machineCount])
                            : t("No CNC machines have been created yet.")}</p>
                        ${panel.editable ? "" : `<p class="aps-readonly-note">${t("A factory settings manager must create the CNC machines.")}</p>`}
                    </div>
                </article>
                <article class="aps-section is-editable" data-section="cnc_profiles">
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("Operational files")}</span>
                                <h3>${t("Machining profiles")}</h3>
                                <div class="aps-section-desc">${t("Open the standard Machining Profile list. A profile copies one tool and keeps the final depth used for toolpaths.")}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools aps-cnc-presets__actions">${[
                            uiButton({
                                label: t("Manage machining profiles"),
                                variant: "primary",
                                className: "aps-cnc-profile-manage",
                            }),
                            panel.editable ? uiButton({
                                label: t("Add a profile"),
                                variant: "secondary",
                                className: "aps-cnc-profile-add",
                            }) : "",
                        ].filter(Boolean).join("")}</div>
                    </div>
                    <div class="aps-cnc-presets">
                        <p class="aps-cnc-presets__empty">${Number(panel.profileCount || 0)
                            ? t("{0} machining profiles are available.", [Number(panel.profileCount || 0)])
                            : t("No machining profiles have been created yet.")}</p>
                        ${panel.editable ? "" : `<p class="aps-readonly-note">${t("A factory settings manager must create the machining profiles.")}</p>`}
                    </div>
                </article>
                ${operationDefaultsMarkup(panel)}
            `;
        }

        function sectionCard(section) {
            const stateClass = section.editable ? "is-editable" : "is-readonly";
            return `
                <article class="aps-section ${stateClass}" data-section="${esc(section.key)}">
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("Section settings")}</span>
                                <h3>${esc(section.title)}</h3>
                                <div class="aps-section-desc">${esc(section.description)}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools">
                            ${section.editable ? uiButton({
                                label: t("Edit"),
                                variant: "secondary",
                                className: "aps-edit",
                                attrs: {
                                    "data-section": section.key,
                                    title: t("Edit this section"),
                                    "aria-label": t("Edit this section"),
                                },
                            }) : ""}
                        </div>
                    </div>
                    <div class="aps-values">${section.rows.map(rowHtml).join("")}</div>
                    ${section.editable ? "" : `
                        <div class="aps-readonly-note">${t("You can review the values here, but editing this section is not available for your current permissions.")}</div>
                    `}
                </article>
            `;
        }

        function legacySettingsDetails(model) {
            if (!model.hasLegacy) return "";
            return `
                <details class="aps-legacy">
                    <summary>
                        <span class="aps-legacy-summary-copy">
                            <span class="aps-legacy-icon" aria-hidden="true">↺</span>
                            <span><strong>${t("Legacy settings data kept")}</strong><small>${t("Historical values kept for documentation that do not affect current operations")}</small></span>
                        </span>
                        <span class="aps-readonly-chip">${t("Read-only")}</span>
                    </summary>
                    <div class="aps-legacy-body">
                        <div class="aps-legacy-copy">${t("These values were used in legacy stock and board remnant functions that have been operationally retired. We did not delete them from the database, and they appear here only so that all factory settings data stays in one place without losing any historical value.")}</div>
                        <div class="aps-legacy-grid">${model.legacy.map(rowHtml).join("")}</div>
                    </div>
                </details>
            `;
        }

        function render(model) {
            if (model.activeTab === "operational_files") {
                renderOperationalFiles(model);
                return;
            }
            $body.html(`
                <div class="almdina-ui aps-shell alm-page alm-page--admin" dir="${uiDirection()}">
                    <header class="aps-hero alm-page-intro alm-page-intro--accented">
                        <div class="aps-hero-layout">
                            <div class="aps-hero-copy alm-page-intro__copy">
                                <div class="aps-hero-titles">
                                    <h2 class="alm-page-intro__title">${t("Default factory operating settings")}</h2>
                                    <p class="alm-page-intro__description">${t("Active operating values approved for all operations and workstations")}</p>
                                </div>
                            </div>
                        </div>
                    </header>

                    <div class="aps-tab-panel" data-aps-tab-panel="settings" role="tabpanel">
                        <div class="aps-section-intro alm-section-header">
                            <div>
                                <span class="alm-section-header__kicker">${t("Active settings")}</span>
                                <strong class="alm-section-header__title">${t("Configure each group from its dedicated place")}</strong>
                            </div>
                            <span class="aps-section-intro-note alm-section-header__note">${t("Editing is shown only for sections you are allowed to edit")}</span>
                        </div>
                        <section class="aps-sections">
                            ${model.sections.map(sectionCard).join("")}
                            ${model.canManageWhatsAppSession ? `
                            <article class="aps-section aps-whatsapp" data-whatsapp-root>
                                <div class="aps-whatsapp-loading">${t("Loading WhatsApp status...")}</div>
                            </article>
                            ` : ""}
                            ${model.showBackupPanel ? `
                            <article class="aps-section aps-backup" data-backup-root>
                                <div class="aps-backup-loading">${t("Loading backup history...")}</div>
                            </article>
                            ` : ""}
                        </section>
                        ${legacySettingsDetails(model)}
                        <div class="aps-note">
                            <span class="aps-note-icon" aria-hidden="true">i</span>
                            <div>${t("The legacy Almdina ERP Settings form link is now a historical route only and will be redirected to this page automatically. No value is deleted from the log on redirect, and contact numbers accept multiple lines such as: landline, mobile, WhatsApp.")}</div>
                        </div>
                    </div>
                </div>
            `);
        }

        function renderOperationalFiles(model) {
            $body.html(`
                <div class="almdina-ui aps-shell alm-page alm-page--admin" dir="${uiDirection()}">
                    <header class="aps-hero alm-page-intro alm-page-intro--accented">
                        <div class="aps-hero-layout">
                            <div class="aps-hero-copy alm-page-intro__copy">
                                <div class="aps-hero-titles">
                                    <h2 class="alm-page-intro__title">${t("Operational file management")}</h2>
                                    <p class="alm-page-intro__description">${t("Operational file settings")}</p>
                                </div>
                            </div>
                        </div>
                    </header>
                    <section class="aps-sections">
                        ${operationalFilesPanel(model)}
                    </section>
                </div>
            `);
        }

        function auditHtml(rows) {
            if (!rows.length) {
                return `<div class="aps-empty"><strong>${t("No log yet")}</strong><span>${t("No recorded changes.")}</span></div>`;
            }
            return `<div class="aps-audit" dir="${uiDirection()}">${rows.map(row => `
                <div class="aps-audit-item">
                    <span class="aps-audit-dot" aria-hidden="true"></span>
                    <div class="aps-audit-content">
                        <div class="aps-audit-head"><strong>${esc(row.action)}</strong><span class="aps-ltr-value" dir="ltr">${esc(row.changed_on)}</span></div>
                        <div class="aps-audit-meta">${t("By")}: ${esc(row.changed_by)} · ${esc(row.source || "")}</div>
                        ${row.changed_fields ? `<div class="aps-audit-fields">${t("Fields")}: ${esc(row.changed_fields)}</div>` : ""}
                    </div>
                </div>
            `).join("")}</div>`;
        }

        function auditLoadingHtml() {
            return `<div class="aps-empty" dir="${uiDirection()}" role="status" aria-live="polite"><strong>${t("Loading the log...")}</strong><span>${t("Restoring the latest factory settings changes.")}</span></div>`;
        }

        function auditErrorHtml(message) {
            return `<div class="aps-error" dir="${uiDirection()}" role="alert"><span class="aps-error-icon" aria-hidden="true">!</span><div><strong>${t("Could not load the log")}</strong><span>${esc(message || t("Could not load the log."))}</span></div></div>`;
        }

        function backupStatusLabel(status) {
            const labels = {
                Queued: t("Pending"),
                Running: t("In progress"),
                Prepared: t("Restore prepared"),
                Completed: t("Completed"),
                Failed: t("Failed"),
            };
            return labels[String(status || "")] || String(status || "—");
        }

        function backupStatusTone(status) {
            if (status === "Completed") return "success";
            if (status === "Failed") return "danger";
            return "warning";
        }

        function importErrorLabel(code) {
            const labels = {
                format: t("Unsupported backup ZIP format."),
                site: t("This backup belongs to another site."),
                versions: t("Backup application versions do not match this site."),
                duplicate: t("A backup with these files already exists."),
                encryption_key: t("Backup encryption key does not match this site."),
                upload_cancelled: t("Backup upload was interrupted."),
            };
            return labels[code] || t("Backup package validation failed.");
        }

        function backupErrorLabel(row) {
            if (row.error_summary === "retention_cleanup_failed") return t("Backup completed; old backup cleanup needs attention.");
            if (row.operation_type === "Imported") return importErrorLabel(row.error_summary);
            if (row.operation_type === "Restore") return t("Restore failed. Check the restore status above.");
            const labels = {
                ssh_authentication_failed: t("SSH authentication failed. Check the configured credentials."),
                ssh_connection_failed: t("Could not reach the backup server. Check the address and network."),
                ssh_remote_path_invalid: t("The remote backup directory is unavailable or not writable."),
                ssh_upload_failed: t("External backup upload failed."),
                restore_in_progress: t("A restore is already in progress for this site."),
            };
            return labels[row.error_summary] || t("Backup operation failed.");
        }

        function restorePhaseLabel(phase) {
            const labels = {
                QUEUED: t("Restore queued"), PREFLIGHT: t("Checking restore prerequisites"),
                SAFETY_BACKUP: t("Creating safety backup"), MAINTENANCE: t("Site in maintenance"),
                RESTORING: t("Restoring database and files"), MIGRATING: t("Updating database schema"),
                VERIFYING: t("Verifying restored site"), RECOVERING: t("Recovering the safety backup"),
                COMPLETED: t("Restore completed and verified"),
                RECOVERED_AFTER_FAILURE: t("Restore failed; safety backup recovered"),
                MANUAL_INTERVENTION_REQUIRED: t("Restore needs administrator intervention"),
            };
            return labels[phase] || t("Restore status unavailable");
        }

        function sizeLabel(value) {
            const bytes = Number(value || 0);
            if (!Number.isFinite(bytes) || bytes <= 0) return "—";
            if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
            if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
            return `${(bytes / 1024).toFixed(1)} KB`;
        }

        function backupHistoryHtml(snapshot = {}) {
            const rows = Array.isArray(snapshot.history) ? snapshot.history : [];
            const restorable = new Map((snapshot.restorable || []).map(row => [row.operation_id, row]));
            const restoreBlocked = snapshot.restore_status && snapshot.restore_status.phase && !["COMPLETED", "RECOVERED_AFTER_FAILURE"].includes(snapshot.restore_status.phase);
            if (!rows.length) {
                return `<div class="aps-empty"><strong>${t("No backups yet")}</strong><span>${t("Use Create Backup Now to create the first local backup.")}</span></div>`;
            }
            const rowHtml = row => {
                const candidate = restorable.get(row.operation_id);
                const downloadButton = candidate && snapshot.permissions && snapshot.permissions.can_download
                    ? uiButton({ label: t("Download ZIP"), variant: "secondary", className: "aps-backup-download", attrs: { "data-operation-id": row.operation_id } })
                    : "";
                const restoreButton = candidate && snapshot.permissions && snapshot.permissions.can_restore && snapshot.restore_runtime_ready && !restoreBlocked
                    ? uiButton({
                        label: t("Restore"),
                        variant: "danger",
                        className: "aps-backup-restore",
                        attrs: {
                            "data-operation-id": row.operation_id,
                            "data-backup-identifier": row.backup_identifier || "",
                            "data-requested-on": row.requested_on || "",
                            "data-total-size": row.total_size || 0,
                        },
                    })
                    : "";
                return `
                    <div class="aps-backup-row">
                        <div class="aps-backup-row-main">
                            <div><strong class="aps-ltr-value" dir="ltr">${esc(row.backup_identifier || row.operation_id || "—")}</strong><span>${esc(row.operation_type === "Imported" ? t("Imported") : row.operation_type || "")} · ${esc(row.target || "")}</span></div>
                            ${uiBadge({ label: row.operation_type === "Imported" && row.status === "Running" ? t("Verifying backup") : backupStatusLabel(row.status), tone: backupStatusTone(row.status) })}
                        </div>
                        <div class="aps-backup-row-meta">
                            <span>${esc(row.requested_on || "—")}</span>
                            <span class="aps-ltr-value" dir="ltr">${esc(sizeLabel(row.total_size))}</span>
                            ${row.error_summary ? `<span class="aps-backup-error">${esc(backupErrorLabel(row))}</span>` : ""}
                            ${restoreButton}
                            ${downloadButton}
                        </div>
                    </div>
                `;
            };
            const available = rows.filter(row => restorable.has(row.operation_id));
            return `<h4>${t("Available backups")}</h4><div class="aps-backup-history">${available.length ? available.map(rowHtml).join("") : `<div class="aps-empty">${t("No available backups")}</div>`}</div>
                <h4>${t("Operation history")}</h4><div class="aps-backup-history">${rows.map(rowHtml).join("")}</div>`;
        }

        function backupHtml(snapshot = {}) {
            const canManage = Boolean(snapshot.permissions && snapshot.permissions.can_manage);
            const canRestore = Boolean(snapshot.permissions && snapshot.permissions.can_restore);
            const restore = snapshot.restore_status || {};
            const active = restore.phase && !["COMPLETED", "RECOVERED_AFTER_FAILURE"].includes(restore.phase);
            const latest = snapshot.latest || {};
            const upcoming = snapshot.upcoming || {};
            return `
                <div class="aps-section-head">
                    <div class="aps-section-copy">
                        <span class="aps-section-accent" aria-hidden="true"></span>
                        <div class="aps-section-titles">
                            <span class="aps-section-kicker">${t("Administration and execution")}</span>
                            <h3>${t("Backup History & Actions")}</h3>
                            <div class="aps-section-desc">${t("Every backup is created with the official Frappe engine, and the result appears here without exposing local paths or credentials.")}</div>
                        </div>
                    </div>
                    <div class="aps-section-tools aps-backup-actions">
                        ${canManage ? uiButton({ label: t("Test SSH Connection"), variant: "secondary", className: "aps-backup-test" }) : ""}
                        ${canManage ? uiButton({ label: t("Create Backup Now"), variant: "primary", className: "aps-backup-create", disabled: Boolean(active || snapshot.backup_running) }) : ""}
                        ${canManage ? uiButton({ label: t("Upload Backup ZIP"), variant: "secondary", className: "aps-backup-upload", disabled: Boolean(active) }) : ""}
                    </div>
                </div>
                ${canManage ? `<div class="aps-backup-upload-progress" role="status" aria-live="polite"></div>` : ""}
                <div class="aps-backup-summary"><span>${t("Latest local backup")}: ${esc(latest.local && latest.local.completed_on || "—")}</span><span>${t("Latest external backup")}: ${esc(latest.external && latest.external.completed_on || "—")}</span><span>${t("Next local backup")}: ${esc(upcoming.local || "—")}</span><span>${t("Next external backup")}: ${esc(upcoming.external || "—")}</span></div>
                ${canRestore && restore.phase ? `<div class="aps-readonly-note aps-restore-status" role="status" aria-live="polite"><strong>${esc(restorePhaseLabel(restore.phase))}</strong><span>${esc(restore.updated_at ? new Date(restore.updated_at * 1000).toLocaleString() : "")}</span></div>` : ""}
                ${canRestore && !snapshot.restore_runtime_ready ? `<div class="aps-readonly-note">${t("Restore is disabled until DB root credentials are configured in the operational Frappe settings.")}</div>` : ""}
                ${backupHistoryHtml(snapshot)}
            `;
        }

        function renderBackup(snapshot) {
            const $root = $body.find("[data-backup-root]");
            if ($root.length) $root.html(backupHtml(snapshot));
        }

        function renderBackupError(message) {
            const $root = $body.find("[data-backup-root]");
            if ($root.length) $root.html(`<div class="aps-error" role="alert"><span class="aps-error-icon" aria-hidden="true">!</span><div><strong>${t("Could not load backup management")}</strong><span>${esc(message || t("An unexpected error occurred."))}</span></div></div>`);
        }

        function renderRestoreOffline() {
            const $root = $body.find("[data-backup-root]");
            if (!$root.length) return;
            const html = `<strong>${esc(t("Site maintenance or connection interrupted"))}</strong><span>${esc(t("Restore outcome is not confirmed. The status will update when the site is available."))}</span>`;
            const $status = $root.find(".aps-restore-status");
            if ($status.length) $status.attr("role", "status").html(html);
            else $root.html(`<div class="aps-readonly-note aps-restore-status" role="status" aria-live="polite">${html}</div>`);
        }

        function statusLabel(status) {
            const labels = {
                ready: t("Running"),
                created: t("Created"),
                initializing: t("Initializing"),
                qr_ready: t("Waiting for code scan"),
                authenticating: t("Verifying"),
                disconnected: t("Not connected"),
                action_required: t("Needs action"),
                failed: t("Failed"),
            };
            const key = String(status || "").trim();
            return labels[key] || (key ? key : t("Unknown"));
        }

        function whatsappHtml(snapshot = {}) {
            if (snapshot.configured === false) {
                return `
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("External integration")}</span>
                                <h3>${t("WhatsApp session")}</h3>
                                <div class="aps-section-desc">${esc(snapshot.reason || t("WhatsApp server address or API key is not configured."))}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools">
                            <span class="aps-permission readonly"><span class="aps-permission-dot" aria-hidden="true"></span>${t("Not configured")}</span>
                        </div>
                    </div>
                `;
            }
            if (!snapshot.session) {
                return `
                    <div class="aps-section-head">
                        <div class="aps-section-copy">
                            <span class="aps-section-accent" aria-hidden="true"></span>
                            <div class="aps-section-titles">
                                <span class="aps-section-kicker">${t("External integration")}</span>
                                <h3>${t("WhatsApp session")}</h3>
                                <div class="aps-section-desc">${t("Link one session with WhatsApp Web to send measurement sheets to customers.")}</div>
                            </div>
                        </div>
                        <div class="aps-section-tools">
                            <span class="aps-permission readonly"><span class="aps-permission-dot" aria-hidden="true"></span>${t("Not linked")}</span>
                        </div>
                    </div>
                    <div class="aps-actions">
                        ${uiButton({
                            label: t("Create and link WhatsApp"),
                            variant: "primary",
                            className: "aps-whatsapp-create",
                        })}
                    </div>
                `;
            }
            const session = snapshot.session || {};
            const working = Boolean(snapshot.working);
            const rows = [
                [t("Status"), statusLabel(session.status)],
                [t("Name"), session.name],
                [t("Session number"), session.phone],
                [t("Display name"), session.push_name],
            ];
            if (session.last_error) rows.push([t("Last error"), session.last_error]);
            return `
                <div class="aps-section-head">
                    <div class="aps-section-copy">
                        <span class="aps-section-accent" aria-hidden="true"></span>
                        <div class="aps-section-titles">
                            <span class="aps-section-kicker">${t("External integration")}</span>
                            <h3>${t("WhatsApp session")}</h3>
                            <div class="aps-section-desc">${working ? t("Session is connected and customer messages can be sent.") : esc(snapshot.reason || t("Session is not connected."))}</div>
                        </div>
                    </div>
                    <div class="aps-section-tools">
                        <span class="aps-permission ${working ? "" : "readonly"}">
                            <span class="aps-permission-dot" aria-hidden="true"></span>${working ? t("Running") : t("Not running")}
                        </span>
                    </div>
                </div>
                <div class="aps-values">${rows.map(([label, value]) => rowHtml({ label, value })).join("")}</div>
                ${working ? "" : `
                    <div class="aps-actions">
                        ${uiButton({
                            label: t("Reconnect"),
                            variant: "primary",
                            className: "aps-whatsapp-reconnect",
                        })}
                    </div>
                `}
            `;
        }

        function renderWhatsApp(snapshot) {
            const $root = $body.find("[data-whatsapp-root]");
            if (!$root.length) return;
            $root.html(whatsappHtml(snapshot));
        }

        return Object.freeze({
            renderLoading,
            renderError,
            render,
            renderOperationalFiles,
            renderWhatsApp,
            whatsappHtml,
            auditHtml,
            auditLoadingHtml,
            auditErrorHtml,
            renderBackup,
            renderBackupError,
            renderRestoreOffline,
        });
    }

    window.AlmdinaFactoryProductionSettingsRenderer = Object.freeze({ create });
})();
