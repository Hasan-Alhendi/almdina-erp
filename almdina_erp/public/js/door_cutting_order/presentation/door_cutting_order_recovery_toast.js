/* Presentation timer for the order recovery toast. Checkpoint state stays authoritative. */
(() => {
    "use strict";

    const LIFE_MS = 4000;
    const timers = new WeakMap();

    function clearTimer(element) {
        const timer = timers.get(element);
        if (timer == null) return;
        clearTimeout(timer);
        timers.delete(element);
    }

    function clearConceal(element) {
        if (!element || element.__dcoConcealTimer == null) return;
        clearTimeout(element.__dcoConcealTimer);
        element.__dcoConcealTimer = null;
    }

    function unbindResize(element) {
        const place = element && element.__dcoToastPlace;
        if (!place || !window.removeEventListener) return;
        window.removeEventListener("resize", place);
        element.__dcoToastPlace = null;
    }

    function measureTop(anchor) {
        if (!anchor || typeof anchor.getBoundingClientRect !== "function") return "";
        const rect = anchor.getBoundingClientRect();
        if (!rect || !Number.isFinite(rect.bottom)) return "";
        return Math.max(16, Math.round(rect.bottom + 16)) + "px";
    }

    function place(element, anchor) {
        if (!element || !element.style) return;
        const top = measureTop(anchor);
        if (top) element.style.top = top;
    }

    function bindResize(element, anchor) {
        if (!element || element.__dcoToastPlace || typeof window.addEventListener !== "function") return;
        const update = () => place(element, anchor);
        element.__dcoToastPlace = update;
        window.addEventListener("resize", update);
    }

    function finishConceal(element, onDismiss, token) {
        if (!element || element.__dcoConcealToken !== token || element.dataset.recoveryFinished === "1") return;
        element.dataset.recoveryFinished = "1";
        element.dataset.recoveryLive = "0";
        element.hidden = true;
        if (typeof onDismiss === "function") onDismiss();
    }

    function conceal(element, onDismiss) {
        if (!element || element.dataset.recoveryConcealed === "1") return;
        clearTimer(element);
        clearConceal(element);
        const token = (element.__dcoConcealToken || 0) + 1;
        element.__dcoConcealToken = token;
        element.dataset.recoveryConcealed = "1";
        element.dataset.recoveryLive = "0";
        if (element.classList && typeof element.classList.add === "function") {
            element.classList.add("is-leaving");
        }
        if (typeof element.addEventListener === "function") {
            element.addEventListener("animationend", () => finishConceal(element, onDismiss, token), { once: true });
        }
        element.__dcoConcealTimer = setTimeout(() => {
            element.__dcoConcealTimer = null;
            finishConceal(element, onDismiss, token);
        }, 180);
    }

    function progressBar(element) {
        const existing = typeof element.querySelector === "function"
            ? element.querySelector(".dco-recovery-toast__progress")
            : null;
        if (existing && typeof existing.remove === "function") existing.remove();
        const bar = document.createElement("span");
        bar.className = "dco-recovery-toast__progress";
        bar.setAttribute("aria-hidden", "true");
        element.appendChild(bar);
        return bar;
    }

    function removeProgress(element) {
        const existing = typeof element.querySelector === "function"
            ? element.querySelector(".dco-recovery-toast__progress")
            : null;
        if (existing && typeof existing.remove === "function") existing.remove();
    }

    function armRemoval(element) {
        if (!element || element.dataset.recoveryArmed === "1" || typeof element.remove !== "function") return;
        const original = element.remove.bind(element);
        element.remove = () => {
            clearTimer(element);
            clearConceal(element);
            unbindResize(element);
            original();
        };
        element.dataset.recoveryArmed = "1";
    }

    function bindClose(element, onDismiss) {
        const button = typeof element.querySelector === "function"
            ? element.querySelector(".dco-recovery-toast__close")
            : null;
        if (!button || button.dataset.recoveryBound === "1" || typeof button.addEventListener !== "function") return;
        button.dataset.recoveryBound = "1";
        button.addEventListener("click", (event) => {
            if (event && typeof event.preventDefault === "function") event.preventDefault();
            if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            conceal(element, onDismiss);
        });
    }

    function attach(element, options) {
        const spec = options || {};
        if (!element) return;
        clearConceal(element);
        element.__dcoConcealToken = (element.__dcoConcealToken || 0) + 1;
        armRemoval(element);
        bindClose(element, spec.onDismiss);
        place(element, spec.anchor);
        bindResize(element, spec.anchor);
        if (spec.persistent) {
            clearTimer(element);
            removeProgress(element);
            element.dataset.recoveryLive = "0";
            return;
        }
        if (element.dataset.recoveryLive === "1" && timers.has(element) && spec.restart !== true) return;
        clearTimer(element);
        progressBar(element);
        element.dataset.recoveryLive = "1";
        const timer = setTimeout(() => {
            timers.delete(element);
            conceal(element, spec.onDismiss);
        }, LIFE_MS);
        timers.set(element, timer);
    }

    window.AlmdinaDcoRecoveryToast = Object.freeze({
        LIFE_MS,
        attach,
    });
})();
