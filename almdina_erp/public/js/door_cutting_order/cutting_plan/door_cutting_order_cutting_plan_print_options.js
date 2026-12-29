(() => {
    "use strict";

    if (window.AlmdinaCuttingPlanPrintOptions) return;

    const ROOT_ID = "dco-cutting-plan-print-options";

    function translate(message, replacements) {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.translate === "function") {
            return locale.translate(message, replacements);
        }
        if (typeof __ === "function") {
            return replacements === undefined ? __(message) : __(message, replacements);
        }
        return String(message == null ? "" : message);
    }

    function uiDirection() {
        const locale = window.AlmdinaLocale;
        if (locale && typeof locale.direction === "function") {
            return locale.direction() === "rtl" ? "rtl" : "ltr";
        }
        const html = document.documentElement;
        return html && html.getAttribute("dir") === "rtl" ? "rtl" : "ltr";
    }

    function illustration(colored) {
        const fills = colored ? ["#ACC9DE", "#E5B6A1", "#D7DDA6"] : ["#fff", "#fff", "#fff"];
        const svg = document.createElementNS
            ? document.createElementNS("http://www.w3.org/2000/svg", "svg")
            : document.createElement("svg");
        svg.setAttribute("class", "dco-print-options-dialog__art");
        svg.setAttribute("viewBox", "0 0 52 40");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        svg.innerHTML = `
            <rect x="1" y="1" width="50" height="38" fill="#fff" stroke="#111"></rect>
            <rect x="5" y="6" width="18" height="12" fill="${fills[0]}" stroke="#111"></rect>
            <rect x="26" y="6" width="20" height="12" fill="${fills[1]}" stroke="#111"></rect>
            <rect x="5" y="22" width="28" height="12" fill="${fills[2]}" stroke="#111"></rect>
        `;
        return svg;
    }

    function choiceCard(mode, title, hint, selected) {
        const label = document.createElement("label");
        label.className = "dco-print-options-dialog__choice" + (selected ? " is-selected" : "");
        label.setAttribute("data-print-mode", mode);
        const input = document.createElement("input");
        input.type = "radio";
        input.name = "dco-print-coloring";
        input.value = mode;
        input.checked = selected;
        const copy = document.createElement("span");
        copy.className = "dco-print-options-dialog__copy";
        const strong = document.createElement("strong");
        strong.textContent = title;
        const hintNode = document.createElement("span");
        hintNode.textContent = hint;
        copy.appendChild(strong);
        copy.appendChild(hintNode);
        label.appendChild(input);
        label.appendChild(illustration(mode === "colored"));
        label.appendChild(copy);
        return label;
    }

    let pending = null;

    function closeDialog(root, result) {
        if (root && root.parentNode) root.parentNode.removeChild(root);
        if (document.body && document.body.classList) {
            document.body.classList.remove("dco-print-options-dialog-open");
        }
        const resolve = pending && pending.resolve;
        pending = null;
        if (typeof resolve === "function") resolve(result);
    }

    function choose() {
        if (pending) return pending.promise;
        const previous = document.getElementById(ROOT_ID);
        if (previous && previous.parentNode) previous.parentNode.removeChild(previous);

        const root = document.createElement("div");
        root.id = ROOT_ID;
        root.className = "dco-print-options-dialog";
        root.setAttribute("dir", uiDirection());

        const panel = document.createElement("div");
        panel.className = "dco-print-options-dialog__panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");
        panel.setAttribute("aria-labelledby", "dco-print-options-title");

        const header = document.createElement("div");
        header.className = "dco-print-options-dialog__header";
        const title = document.createElement("h2");
        title.className = "dco-print-options-dialog__title";
        title.id = "dco-print-options-title";
        title.textContent = translate("Print cutting plan");
        header.appendChild(title);

        const choices = document.createElement("div");
        choices.className = "dco-print-options-dialog__choices";
        choices.setAttribute("role", "radiogroup");
        choices.setAttribute("aria-labelledby", "dco-print-options-title");
        choices.appendChild(choiceCard(
            "colored",
            translate("Colored print"),
            translate("Show door colors from the original measurements."),
            false
        ));
        choices.appendChild(choiceCard(
            "plain",
            translate("Print without coloring"),
            translate("Keep the previous cutting-plan print design."),
            true
        ));

        const footer = document.createElement("div");
        footer.className = "dco-print-options-dialog__footer";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "btn btn-default btn-sm dco-print-options-cancel";
        cancel.textContent = translate("Cancel");
        const confirm = document.createElement("button");
        confirm.type = "button";
        confirm.className = "btn btn-primary btn-sm dco-print-options-confirm";
        confirm.textContent = translate("Print");
        footer.appendChild(cancel);
        footer.appendChild(confirm);

        panel.appendChild(header);
        panel.appendChild(choices);
        panel.appendChild(footer);
        root.appendChild(panel);

        let resolveChoice;
        const promise = new Promise((resolve) => {
            resolveChoice = resolve;
        });
        pending = { promise, resolve: resolveChoice };

        function selectedColored() {
            const colored = root.querySelector('input[name="dco-print-coloring"][value="colored"]');
            return Boolean(colored && colored.checked);
        }

        function syncSelected() {
            root.querySelectorAll(".dco-print-options-dialog__choice").forEach((choice) => {
                const input = choice.querySelector("input");
                if (choice.classList) {
                    choice.classList.toggle("is-selected", Boolean(input && input.checked));
                }
            });
        }

        root.addEventListener("change", syncSelected);
        root.addEventListener("click", (event) => {
            if (event.target === root) closeDialog(root, null);
        });
        cancel.addEventListener("click", () => closeDialog(root, null));
        confirm.addEventListener("click", () => {
            closeDialog(root, { pieceColoring: selectedColored() });
        });
        root.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                closeDialog(root, null);
            }
        });

        if (document.body.classList) document.body.classList.add("dco-print-options-dialog-open");
        document.body.appendChild(root);
        if (typeof confirm.focus === "function") confirm.focus();
        return promise;
    }

    window.AlmdinaCuttingPlanPrintOptions = Object.freeze({
        choose,
    });
})();
