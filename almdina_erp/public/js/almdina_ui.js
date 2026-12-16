(() => {
    "use strict";

    if (window.AlmdinaUi) return;

    const BUTTON_VARIANTS = Object.freeze({
        primary: "btn alm-btn-primary",
        secondary: "btn alm-btn-secondary",
        danger: "btn alm-btn-danger",
        success: "btn alm-btn-success",
    });

    function escapeHtml(value) {
        const runtime = window.frappe;
        if (runtime && runtime.utils && typeof runtime.utils.escape_html === "function") {
            return runtime.utils.escape_html(String(value ?? ""));
        }
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function htmlAttr(name, value) {
        if (value === undefined || value === null || value === false) return "";
        return ` ${String(name)}="${escapeHtml(value)}"`;
    }

    function runSilently(task, state) {
        state.silentDepth += 1;
        let result;
        try {
            result = task();
        } catch (error) {
            state.silentDepth -= 1;
            throw error;
        }
        if (result && typeof result.then === "function") {
            return Promise.resolve(result).then(
                value => {
                    state.silentDepth -= 1;
                    return value;
                },
                error => {
                    state.silentDepth -= 1;
                    throw error;
                }
            );
        }
        state.silentDepth -= 1;
        return result;
    }

    function button(options = {}) {
        const variant = String(options.variant || "secondary").trim();
        const size = String(options.size || "").trim();
        const className = String(options.className || "").trim();
        const label = String(options.label || "");
        const type = String(options.type || "button").trim() || "button";
        const disabled = options.disabled === true;
        const attrs = options.attrs && typeof options.attrs === "object" ? options.attrs : {};
        const classes = [
            BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.secondary,
            size,
            className,
        ].filter(Boolean).join(" ");
        const extraAttrs = Object.entries(attrs)
            .map(([key, value]) => htmlAttr(key, value))
            .join("");

        return `<button type="${escapeHtml(type)}" class="${classes}"${disabled ? " disabled" : ""}${extraAttrs}>${escapeHtml(label)}</button>`;
    }

    const STATUS_TONES = Object.freeze({
        success: "success",
        warning: "warning",
        danger: "danger",
        info: "info",
        neutral: "neutral",
    });

    const STATE_KINDS = Object.freeze({
        loading: "loading",
        empty: "empty",
        error: "error",
    });

    function resolveTone(tone) {
        const key = String(tone || "neutral").trim().toLowerCase();
        return STATUS_TONES[key] || STATUS_TONES.neutral;
    }

    function resolveStateKind(kind) {
        const key = String(kind || "empty").trim().toLowerCase();
        return STATE_KINDS[key] || STATE_KINDS.empty;
    }

    function empty(options = {}) {
        const message = String(options.message || "");
        const title = String(options.title || "").trim();
        const className = String(options.className || "").trim();
        const action = String(options.actionHtml || "").trim();
        const classes = ["alm-empty", className].filter(Boolean).join(" ");
        const titleHtml = title ? `<strong>${escapeHtml(title)}</strong>` : "";
        const actionHtml = action ? `<div class="alm-empty-action">${action}</div>` : "";

        return `<div class="${classes}" role="status">${titleHtml}${escapeHtml(message)}${actionHtml}</div>`;
    }

    function badge(options = {}) {
        const label = String(options.label || "");
        const tone = resolveTone(options.tone);
        const className = String(options.className || "").trim();
        const classes = ["alm-badge", `alm-badge--${tone}`, className].filter(Boolean).join(" ");
        return `<span class="${classes}">${escapeHtml(label)}</span>`;
    }

    function status(options = {}) {
        const label = String(options.label || "");
        const tone = resolveTone(options.tone);
        const className = String(options.className || "").trim();
        const withDot = options.withDot !== false;
        const classes = ["alm-status", `alm-status--${tone}`, className].filter(Boolean).join(" ");
        const dotHtml = withDot
            ? '<span class="alm-status__dot" aria-hidden="true"></span>'
            : "";
        return `<span class="${classes}">${dotHtml}${escapeHtml(label)}</span>`;
    }

    function state(options = {}) {
        const kind = resolveStateKind(options.kind);
        const title = String(options.title || "").trim();
        const message = String(options.message || "");
        const className = String(options.className || "").trim();
        const action = String(options.actionHtml || "").trim();
        const classes = ["alm-state", `alm-state--${kind}`, className].filter(Boolean).join(" ");
        const role = kind === "error" ? "alert" : "status";
        const live = kind === "loading" ? ' aria-live="polite" aria-busy="true"' : "";
        const spinnerHtml = kind === "loading"
            ? '<span class="alm-state__spinner" aria-hidden="true"></span>'
            : "";
        const titleHtml = title
            ? `<strong class="alm-state__title">${escapeHtml(title)}</strong>`
            : "";
        const messageHtml = message
            ? `<span class="alm-state__message">${escapeHtml(message)}</span>`
            : "";
        const actionHtml = action
            ? `<div class="alm-state__action">${action}</div>`
            : "";

        return `<div class="${classes}" role="${role}"${live}>${spinnerHtml}${titleHtml}${messageHtml}${actionHtml}</div>`;
    }

    function resolveParent(parent) {
        if (!parent) return null;
        if (parent.jquery) return parent;
        if (parent instanceof Element) return $(parent);
        return $(parent);
    }

    function control(options = {}) {
        const runtime = window.frappe;
        if (!runtime || !runtime.ui || !runtime.ui.form || typeof runtime.ui.form.make_control !== "function") {
            throw new Error("frappe.ui.form.make_control is required for AlmdinaUi.control");
        }
        const $parent = resolveParent(options.parent);
        if (!$parent || !$parent.length) {
            throw new Error("AlmdinaUi.control requires a parent element");
        }

        const fieldname = String(options.fieldname || options.name || "control").trim() || "control";
        const fieldtype = String(options.fieldtype || "Data").trim() || "Data";
        const extraDf = options.df && typeof options.df === "object" ? options.df : {};
        const defaultValue = options.value !== undefined ? options.value : options.default;
        const df = Object.assign(
            {
                fieldname,
                fieldtype,
                label: options.label || "",
                placeholder: options.placeholder || "",
                read_only: options.readOnly ? 1 : 0,
                reqd: options.required ? 1 : 0,
            },
            extraDf,
            {
                fieldname,
                fieldtype,
            }
        );
        if (defaultValue !== undefined && defaultValue !== null && df.default === undefined) {
            df.default = defaultValue;
        }
        if (options.options !== undefined && df.options === undefined) {
            df.options = options.options;
        }

        const className = String(options.className || "").trim();
        const onlyInput = options.onlyInput !== false;
        $parent.empty().addClass("alm-control");
        if (className) $parent.addClass(className);

        const frappeControl = runtime.ui.form.make_control({
            df,
            parent: $parent,
            render_input: true,
            only_input: onlyInput,
        });
        frappeControl.refresh();

        const onChange = typeof options.onChange === "function" ? options.onChange : null;
        const input = frappeControl.$input;
        let disposed = false;
        let initializing = true;
        const lifecycleState = { silentDepth: 0 };
        if (onChange) {
            const nativeChange = df.change || df.onchange;
            df.change = function nativeChangeBridge(event) {
                const notify = () => {
                    if (!initializing && lifecycleState.silentDepth === 0 && !disposed) {
                        onChange(this.get_value(), this, event);
                    }
                };
                const result = typeof nativeChange === "function"
                    ? nativeChange.apply(this, arguments)
                    : undefined;
                if (result && typeof result.then === "function") {
                    return Promise.resolve(result).then(value => {
                        notify();
                        return value;
                    });
                }
                notify();
                return result;
            };
        }
        if (defaultValue !== undefined && defaultValue !== null && String(defaultValue) !== "") {
            const initialValue = runSilently(
                () => frappeControl.set_value(defaultValue),
                lifecycleState
            );
            if (initialValue && typeof initialValue.then === "function") {
                initialValue.then(
                    () => { initializing = false; },
                    () => { initializing = false; }
                );
            } else {
                initializing = false;
            }
        } else {
            initializing = false;
        }

        function dispose() {
            if (disposed) return false;
            disposed = true;
            $parent.empty().removeClass("alm-control");
            if (className) $parent.removeClass(className);
            return true;
        }

        return Object.freeze({
            control: frappeControl,
            dispose,
            getValue() {
                return frappeControl.get_value();
            },
            setValue(value) {
                if (!disposed) {
                    return runSilently(
                        () => frappeControl.set_value(value),
                        lifecycleState
                    );
                }
                return Promise.resolve();
            },
            focus() {
                if (!disposed && input && typeof input.focus === "function") input.focus();
            },
        });
    }

    function filterGroup(options = {}) {
        const runtime = window.frappe;
        if (!runtime || !runtime.ui || typeof runtime.ui.FieldGroup !== "function") {
            throw new Error("frappe.ui.FieldGroup is required for AlmdinaUi.filterGroup");
        }
        const $parent = resolveParent(options.parent);
        if (!$parent || !$parent.length) {
            throw new Error("AlmdinaUi.filterGroup requires a parent element");
        }

        const className = String(options.className || "").trim();
        $parent.empty().addClass("alm-filter-group");
        if (className) $parent.addClass(className);

        const onChange = typeof options.onChange === "function" ? options.onChange : null;
        let initializing = true;
        let disposed = false;
        const lifecycleState = { silentDepth: 0 };
        const fields = (Array.isArray(options.fields) ? options.fields : []).map(field => {
            const df = Object.assign({}, field);
            if (onChange) {
                const nativeChange = df.change || df.onchange;
                df.change = function nativeChangeBridge(event) {
                    const notify = () => {
                        if (!initializing && lifecycleState.silentDepth === 0 && !disposed) {
                            onChange(
                                this.df.fieldname,
                                this.get_value(),
                                getValues(),
                                this,
                                event
                            );
                        }
                    };
                    const result = typeof nativeChange === "function"
                        ? nativeChange.apply(this, arguments)
                        : undefined;
                    if (result && typeof result.then === "function") {
                        return Promise.resolve(result).then(value => {
                            notify();
                            return value;
                        });
                    }
                    notify();
                    return result;
                };
            }
            return df;
        });
        const fieldGroup = new runtime.ui.FieldGroup({
            parent: $parent,
            fields,
            no_submit_on_enter: options.noSubmitOnEnter !== false,
        });
        fieldGroup.make();

        const initialValues = options.values && typeof options.values === "object" ? options.values : {};

        function getValues() {
            return fieldGroup.get_values(true) || {};
        }

        function setValue(fieldname, value) {
            if (fieldGroup.fields_dict[fieldname]) {
                return runSilently(
                    () => fieldGroup.set_value(fieldname, value),
                    lifecycleState
                );
            }
            return Promise.resolve();
        }

        function dispose() {
            if (disposed) return false;
            disposed = true;
            $parent.empty().removeClass("alm-filter-group");
            if (className) $parent.removeClass(className);
            return true;
        }

        const initialValuesPromise = runSilently(
            () => Promise.all(
                Object.entries(initialValues).map(([fieldname, value]) => setValue(fieldname, value))
            ),
            lifecycleState
        );
        initialValuesPromise.then(
            () => { initializing = false; },
            () => { initializing = false; }
        );

        return Object.freeze({
            fieldGroup,
            dispose,
            getValues,
            getValue(fieldname) {
                const field = fieldGroup.fields_dict[fieldname];
                return field && typeof field.get_value === "function" ? field.get_value() : undefined;
            },
            setValue,
            setValues(values = {}) {
                return Promise.all(
                    Object.entries(values).map(([fieldname, value]) => setValue(fieldname, value))
                );
            },
            focus(fieldname) {
                const field = fieldGroup.fields_dict[fieldname];
                if (field && typeof field.set_focus === "function") field.set_focus();
            },
        });
    }

    const FILE_UPLOADER_PRESETS = Object.freeze({
        securePrivate: Object.freeze({
            folder: "Home/Attachments",
            make_attachments_public: false,
            allow_toggle_private: false,
            allow_multiple: false,
            disable_file_browser: true,
            allow_web_link: false,
            allow_take_photo: false,
        }),
    });

    function fileUploader(options = {}) {
        const runtime = window.frappe;
        if (!runtime || !runtime.ui || typeof runtime.ui.FileUploader !== "function") {
            throw new Error("frappe.ui.FileUploader is required for AlmdinaUi.fileUploader");
        }
        const presetName = String(options.preset || "").trim();
        const preset = presetName && FILE_UPLOADER_PRESETS[presetName]
            ? FILE_UPLOADER_PRESETS[presetName]
            : {};
        const merged = Object.assign({}, preset, options);
        delete merged.preset;
        return new runtime.ui.FileUploader(merged);
    }

    function errorPreview(preview, label) {
        if (!preview) return "";
        // Only normalized numeric geometry reaches this renderer.
        const [left, bottom, right, top] = preview.bounds;
        const padding = Math.max(5, (right - left) * 0.04, (top - bottom) * 0.04);
        const viewBox = [left - padding, bottom - padding, right - left + padding * 2, top - bottom + padding * 2].join(" ");
        const paths = preview.paths.map((rings, index) => {
            const d = rings.map(ring => "M " + ring.map(point => point.join(" ")).join(" L ") + " Z").join(" ");
            const color = index === 0 ? "#b42318" : "#175cd3";
            return `<path d="${d}" fill="${color}" fill-opacity="0.16" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" fill-rule="evenodd"/>`;
        }).join("");
        return `<details class="alm-error-preview"><summary>${escapeHtml(label)}</summary><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeHtml(label)}" viewBox="${viewBox}" width="100%" height="280"><title>${escapeHtml(label)}</title><g transform="translate(0 ${bottom + top}) scale(1 -1)">${paths}</g></svg></details>`;
    }

    function errorDialog(error, options = {}) {
        if (typeof options.isCurrent === "function" && !options.isCurrent()) return null;
        const frontend = window.AlmdinaFrontend;
        const runtime = window.frappe;
        if (!frontend || !runtime || typeof runtime.msgprint !== "function") return null;
        const t = message => typeof __ === "function" ? __(message) : message;
        const problem = frontend.normalizeError(error, options);
        const cards = problem.issues.map(item => {
            const code = String(item.code || "");
            const pieceIssue = ["OVERLAY_", "LINER_", "PIECE_", "CUT_SIZE", "SPECIAL_SIZE"].some(
                prefix => code.indexOf(prefix) === 0
            );
            const targetLabel = pieceIssue ? t("Affected piece") : t("Problem location");
            const target = item.target ? `<p><strong>${escapeHtml(targetLabel)}:</strong> ${escapeHtml(item.target)}</p>` : "";
            const action = item.action ? `<p><strong>${escapeHtml(t("Next step"))}:</strong> ${escapeHtml(item.action)}</p>` : "";
            const details = item.details.length ? `<details><summary>${escapeHtml(t("Details"))}</summary><ul>${item.details.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul></details>` : "";
            const table = item.table.length ? `<table class="table table-bordered"><tbody>${item.table.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";
            const highlight = item.highlight ? `<p>${escapeHtml(item.highlight)}</p>` : "";
            return `<section class="alm-error-card"><p><strong>${escapeHtml(item.problem)}</strong></p>${highlight}${target}${action}${details}${table}${errorPreview(item.preview, t("Affected cut paths (read-only detail)"))}<small>${escapeHtml(item.code)}</small></section>`;
        }).join("");
        let footer = "";
        if (problem.outcome === "unknown") footer = t("The result could not be confirmed. Check the current status before repeating the operation.");
        else if (options.outcomeMessages) footer = options.outcomeMessages[problem.outcome] || "";
        const reference = problem.requestReference
            ? `<p>${escapeHtml(t("Support reference"))}: <code dir="ltr">${escapeHtml(problem.requestReference)}</code></p>` : "";
        const overflow = problem.hasMore ? `<p>${escapeHtml(t("Some diagnostic details were omitted. Correct the listed issues and validate again."))}</p>` : "";
        const coverage = problem.partialValidation ? `<p>${escapeHtml(t("Validation stopped at these issues. Further checks may remain."))}</p>` : "";
        const message = `<div class="almdina-ui"><div class="alm-error-summary" role="alert">${cards || `<p>${escapeHtml(problem.message)}</p>`}${overflow}${coverage}${footer ? `<p>${escapeHtml(footer)}</p>` : ""}${reference}</div></div>`;
        // msgprint reuses a Desk-global singleton. A document-owned cleanup
        // must never hide a later, unrelated message in that same singleton.
        let closed = false;
        const close = () => {
            if (closed) return;
            closed = true;
            dialog.hide();
        };
        const dialog = new runtime.ui.Dialog({
            title: escapeHtml(problem.title || options.title || t("The operation could not be completed")),
            size: "large",
            secondary_action_label: t("Close"),
            secondary_action: close,
            onhide() {
                closed = true;
                dialog.$wrapper.remove();
            },
        });
        dialog.$body.html(message);
        dialog.show();
        return Object.freeze({ hide: close });
    }

    window.AlmdinaUi = Object.freeze({
        button,
        control,
        filterGroup,
        fileUploader,
        fileUploaderPresets: FILE_UPLOADER_PRESETS,
        empty,
        badge,
        status,
        state,
        escapeHtml,
        errorDialog,
    });
})();
