(() => {
    "use strict";

    if (window.AlmdinaPlanBoardPresenter) return;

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
            const value = locale.direction();
            if (value === "ltr" || value === "rtl") return value;
        }
        const root = typeof document !== "undefined" ? document.documentElement : null;
        const dir = root && root.getAttribute("dir");
        return dir === "ltr" ? "ltr" : "rtl";
    }

    const BOARD_GAP_PX = 8;
    const BOARD_CARD_CHROME_PX = 12;
    const BOARD_VIEWPORT_HEIGHT_RATIO = 0.68;
    const MOBILE_VIEWPORT_MAX_PX = 600;
    const TABLET_VIEWPORT_MAX_PX = 1024;
    const TWO_COLUMN_MIN_PX = 520;
    const THREE_COLUMN_MIN_PX = 760;
    const FOUR_COLUMN_MIN_PX = 1180;
    // Five columns only when each card can stay at the three-column floor:
    // (760 - 2×8) / 3 = 248px, plus four 8px gaps.
    const FIVE_COLUMN_MIN_PX = 1272;
    const FOCUS_INITIAL_ZOOM = 1.25;
    const FOCUS_MIN_ZOOM = 1;
    const FOCUS_MAX_ZOOM = 2;
    const FOCUS_ZOOM_STEP = 0.25;

    function escapeHtml(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function originalEdgeLabel(edge) {
        const labels = {
            right: "Original edge · right",
            left: "Original edge · left",
            top: "Original edge · top",
            bottom: "Original edge · bottom",
        };
        return translate(labels[edge] || "Original edge");
    }

    function orderedOriginalEdges(edges) {
        const present = new Set(edges || []);
        return ["top", "bottom", "right", "left"].filter(edge => present.has(edge));
    }

    function buildOriginalEdgeCaption(edges) {
        const ordered = orderedOriginalEdges(edges);
        const caption = document.createElement("div");
        caption.className = "dco-board-original-edges";
        caption.setAttribute("aria-hidden", "true");
        ordered.forEach(edge => {
            const marker = document.createElement("span");
            marker.className = `dco-board-original-edge dco-board-original-edge--${edge}`;
            marker.textContent = originalEdgeLabel(edge);
            caption.appendChild(marker);
        });
        return caption;
    }

    function ensureOriginalBoardEdges(planRoot, plan, originalEdgesForSheet) {
        const sheets = (plan && plan.sheets) || [];
        const cards = [...planRoot.querySelectorAll(".dco-sheet-card")];
        cards.forEach((card, index) => {
            const board = card.querySelector(":scope > .dco-sheet-board");
            if (!board) return;
            const edges = originalEdgesForSheet(plan, sheets[index]);
            const signature = edges.join("|");
            const caption = card.querySelector(":scope > .dco-board-original-edges");
            if (board.dataset.originalEdgeSignature === signature && (!edges.length || caption)) return;
            if (caption) caption.remove();
            board.querySelectorAll(":scope > .dco-board-original-edge").forEach(marker => marker.remove());
            if (edges.length) card.insertBefore(buildOriginalEdgeCaption(edges), board);
            board.dataset.originalEdgeSignature = signature;
        });
    }

    function isPhoneGallery() {
        const device = window.AlmdinaResponsiveDevice;
        if (device && typeof device.isPhoneDevice === "function") {
            return Boolean(device.isPhoneDevice());
        }
        const viewport = Number(window.innerWidth || 0);
        return viewport <= MOBILE_VIEWPORT_MAX_PX;
    }

    function desiredBoardColumns(width) {
        const available = Number(width || 0);
        const viewport = Number(window.innerWidth || available || 0);
        if (isPhoneGallery()) return 2;
        if (available < TWO_COLUMN_MIN_PX) return 1;
        if (viewport <= TABLET_VIEWPORT_MAX_PX || available < THREE_COLUMN_MIN_PX) return 2;
        if (available >= FIVE_COLUMN_MIN_PX) return 5;
        if (available >= FOUR_COLUMN_MIN_PX) return 4;
        return 3;
    }

    function boardAspect(board) {
        if (!board) return 0.5;
        const width = parseFloat(board.style.width) || board.clientWidth || 0;
        const height = parseFloat(board.style.height) || board.clientHeight || 0;
        if (width > 0 && height > 0) return width / height;
        return 0.5;
    }

    function ensureBoardFocusButton(card) {
        const title = card && card.querySelector(":scope > .dco-sheet-title");
        if (!title || title.querySelector(":scope > .dco-board-focus-trigger")) return;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dco-board-focus-trigger";
        button.setAttribute("aria-label", translate("Enlarge board"));
        button.setAttribute("title", translate("Enlarge board"));
        button.innerHTML = '<span class="dco-board-focus-trigger__icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M9 4H4v5"></path><path d="M15 4h5v5"></path><path d="M9 20H4v-5"></path><path d="M15 20h5v-5"></path></svg></span>';
        title.appendChild(button);
    }

    function ensureBoardGallery(planRoot) {
        if (!planRoot) return null;
        let gallery = planRoot.querySelector(":scope > .dco-board-gallery");
        const directCards = [...planRoot.querySelectorAll(":scope > .dco-sheet-card")];

        if (!gallery && directCards.length) {
            gallery = document.createElement("div");
            gallery.className = "dco-board-gallery";
            planRoot.insertBefore(gallery, directCards[0]);
        }

        if (!gallery) return null;
        directCards.forEach(card => gallery.appendChild(card));
        const warning = planRoot.querySelector(":scope > .dco-unplaced-pieces-warning");
        if (warning && warning.nextElementSibling !== gallery) {
            planRoot.insertBefore(warning, gallery);
        }
        const cutterWarning = planRoot.querySelector(":scope > .dco-addon-cutter-warning");
        if (cutterWarning && cutterWarning.nextElementSibling !== gallery) {
            planRoot.insertBefore(cutterWarning, gallery);
        }
        return gallery;
    }

    function layoutBoardGallery(planRoot) {
        const gallery = ensureBoardGallery(planRoot);
        if (!gallery) return;

        const rootWidth = planRoot.clientWidth || gallery.clientWidth || 0;
        const columns = desiredBoardColumns(rootWidth);
        const phone = isPhoneGallery();
        planRoot.dataset.boardColumns = String(columns);
        if (phone) planRoot.dataset.phoneGallery = "1";
        else delete planRoot.dataset.phoneGallery;

        const gap = phone ? 6 : BOARD_GAP_PX;
        const rawColumnWidth = rootWidth > 0
            ? (rootWidth - gap * Math.max(0, columns - 1)) / columns - BOARD_CARD_CHROME_PX
            : 300;
        const availableColumnWidth = rootWidth > 0
            ? Math.max(phone ? 0 : 150, rawColumnWidth)
            : 300;
        const viewportHeight = Math.max(480, window.innerHeight || 720);

        gallery.querySelectorAll(":scope > .dco-sheet-card").forEach(card => {
            const board = card.querySelector(":scope > .dco-sheet-board");
            if (!board) return;
            const aspect = boardAspect(board);
            board.style.setProperty("--dco-board-aspect", `${aspect} / 1`);

            if (columns === 1) {
                board.style.removeProperty("--dco-board-screen-max-width");
            } else {
                const viewportWidthCap = viewportHeight * BOARD_VIEWPORT_HEIGHT_RATIO * aspect;
                const fitted = Math.min(availableColumnWidth, viewportWidthCap);
                const widthCap = phone ? Math.max(0, fitted) : Math.max(145, fitted);
                board.style.setProperty("--dco-board-screen-max-width", `${Math.round(widthCap)}px`);
            }
            ensureBoardFocusButton(card);
        });
        syncDrawingGuide(planRoot);
    }

    function syncDrawingGuide(planRoot) {
        if (!planRoot || typeof planRoot.querySelector !== "function") return;
        const guide = planRoot.querySelector(".dco-drawing-guide");
        if (!guide) return;
        let button = guide.querySelector(".dco-drawing-guide__toggle");
        if (!button && typeof document !== "undefined" && typeof document.createElement === "function") {
            button = document.createElement("button");
            button.type = "button";
            button.className = "dco-drawing-guide__toggle";
            const label = translate("Line and add-on guide");
            button.textContent = label;
            button.setAttribute("aria-label", label);
            if (typeof guide.insertBefore === "function") guide.insertBefore(button, guide.firstChild || null);
            else if (typeof guide.appendChild === "function") guide.appendChild(button);
        }
        if (!guide._dcoGuideToggle && typeof guide.addEventListener === "function") {
            guide._dcoGuideToggle = true;
            guide.addEventListener("click", (event) => {
                const toggle = event.target && event.target.closest
                    ? event.target.closest(".dco-drawing-guide__toggle")
                    : null;
                if (!toggle || (typeof guide.contains === "function" && !guide.contains(toggle))) return;
                const open = guide.classList.toggle("is-open");
                toggle.setAttribute("aria-expanded", open ? "true" : "false");
                if (planRoot.dataset) planRoot.dataset.dcoGuideOpen = open ? "1" : "0";
            });
        }
        const open = Boolean(planRoot.dataset && planRoot.dataset.dcoGuideOpen === "1");
        if (guide.classList) guide.classList.toggle("is-open", open);
        if (button) button.setAttribute("aria-expanded", open ? "true" : "false");
    }

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function closeBoardFocus() {
        const overlay = document.querySelector(".dco-board-focus");
        if (overlay) overlay.remove();
        if (document.body && document.body.classList) {
            document.body.classList.remove("dco-board-focus-open");
        }
    }

    function focusFitWidth(aspect) {
        const viewportHeight = Math.max(320, window.innerHeight || 720);
        const rawWidth = Math.max(280, window.innerWidth || 1280);
        const safeAspect = Number(aspect) > 0 ? Number(aspect) : 0.5;
        if (rawWidth <= 720) {
            const availableBoardHeight = Math.max(220, viewportHeight - 96);
            const byHeight = availableBoardHeight * 0.92 * safeAspect;
            const byWidth = Math.max(160, rawWidth - 28);
            return Math.max(160, Math.min(byHeight, byWidth));
        }
        const desktopHeight = Math.max(520, viewportHeight);
        const desktopWidth = Math.max(720, rawWidth);
        const availableBoardHeight = Math.max(360, desktopHeight - 112);
        const byHeight = availableBoardHeight * 0.92 * safeAspect;
        const byWidth = desktopWidth * 0.82;
        return Math.max(240, Math.min(byHeight, byWidth));
    }

    function applyFocusZoom(overlay, fitWidth, zoom, anchor) {
        if (!overlay) return;
        const normalized = clamp(zoom, FOCUS_MIN_ZOOM, FOCUS_MAX_ZOOM);
        const previous = Number(overlay.dataset.focusZoom || normalized) || normalized;
        const body = overlay.querySelector(".dco-board-focus__body");
        const board = overlay.querySelector(".dco-sheet-board");
        const label = overlay.querySelector(".dco-board-focus__zoom-value");
        const ratio = previous > 0 ? normalized / previous : 1;
        let originX = 0;
        let originY = 0;
        let viewLeft = 0;
        let viewTop = 0;
        if (body && typeof body.getBoundingClientRect === "function" && ratio !== 1) {
            const view = body.getBoundingClientRect();
            const point = anchor || {
                x: view.left + (view.width || 0) / 2,
                y: view.top + (view.height || 0) / 2,
            };
            viewLeft = view.left;
            viewTop = view.top;
            originX = point.x - view.left + (Number(body.scrollLeft) || 0);
            originY = point.y - view.top + (Number(body.scrollTop) || 0);
        }
        if (board) {
            board.style.setProperty("--dco-focus-board-width", `${Math.round(fitWidth * normalized)}px`);
        }
        if (label) label.textContent = `${Math.round(normalized * 100)}%`;
        overlay.dataset.focusZoom = String(normalized);
        if (body && ratio !== 1) {
            const nextView = typeof body.getBoundingClientRect === "function" ? body.getBoundingClientRect() : { left: viewLeft, top: viewTop };
            const focalX = anchor ? anchor.x - nextView.left : (body.clientWidth || 0) / 2;
            const focalY = anchor ? anchor.y - nextView.top : (body.clientHeight || 0) / 2;
            body.scrollLeft = originX * ratio - focalX;
            body.scrollTop = originY * ratio - focalY;
        }
    }

    function bindFocusGestures(overlay, fitWidth) {
        const body = overlay && overlay.querySelector ? overlay.querySelector(".dco-board-focus__body") : null;
        if (!body || body._dcoFocusGestures || typeof body.addEventListener !== "function") return;
        body._dcoFocusGestures = true;
        const pointers = new Map();
        let pinchStart = null;
        let panStart = null;
        const point = (event) => ({ x: event.clientX, y: event.clientY });
        body.addEventListener("pointerdown", (event) => {
            if (event.target && event.target.closest && event.target.closest("button")) return;
            if (typeof body.setPointerCapture === "function") {
                try { body.setPointerCapture(event.pointerId); } catch (error) { /* already released */ }
            }
            pointers.set(event.pointerId, point(event));
            if (pointers.size >= 2) {
                const [first, second] = [...pointers.values()];
                pinchStart = {
                    distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
                    zoom: Number(overlay.dataset.focusZoom || 1),
                    anchor: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
                };
                panStart = null;
            } else if (Number(overlay.dataset.focusZoom || 1) > 1) {
                panStart = {
                    x: event.clientX,
                    y: event.clientY,
                    left: Number(body.scrollLeft) || 0,
                    top: Number(body.scrollTop) || 0,
                };
            }
        });
        body.addEventListener("pointermove", (event) => {
            if (!pointers.has(event.pointerId)) return;
            pointers.set(event.pointerId, point(event));
            if (pointers.size >= 2 && pinchStart) {
                const [first, second] = [...pointers.values()];
                const distance = Math.max(1, Math.hypot(first.x - second.x, first.y - second.y));
                pinchStart.anchor = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
                applyFocusZoom(overlay, fitWidth, pinchStart.zoom * (distance / pinchStart.distance), pinchStart.anchor);
                if (typeof event.preventDefault === "function") event.preventDefault();
                return;
            }
            if (panStart && pointers.size === 1) {
                body.scrollLeft = panStart.left - (event.clientX - panStart.x);
                body.scrollTop = panStart.top - (event.clientY - panStart.y);
                if (typeof event.preventDefault === "function") event.preventDefault();
            }
        });
        const release = (event) => {
            pointers.delete(event.pointerId);
            if (pointers.size < 2) pinchStart = null;
            if (!pointers.size) panStart = null;
        };
        body.addEventListener("pointerup", release);
        body.addEventListener("pointercancel", release);
    }

    function openBoardFocus(card) {
        if (!card) return;
        closeBoardFocus();

        const clone = card.cloneNode(true);
        clone.querySelectorAll(".dco-board-focus-trigger").forEach(button => button.remove());
        const board = clone.querySelector(".dco-sheet-board");
        const sourceBoard = card.querySelector(".dco-sheet-board");
        const aspect = boardAspect(sourceBoard);
        const fitWidth = focusFitWidth(aspect);
        if (board) {
            board.style.setProperty("--dco-board-aspect", `${aspect} / 1`);
        }

        const title = card.querySelector(".dco-sheet-title");
        const titleText = (title?.querySelector(":scope > :first-child")?.textContent || translate("Board details")).trim();
        const statsText = (title?.querySelector(":scope > :nth-child(2)")?.textContent || "").replace(/\s+/g, " ").trim();
        const overlay = document.createElement("div");
        overlay.className = "dco-board-focus";
        overlay.setAttribute("dir", uiDirection());
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", titleText);
        overlay.innerHTML = `
            <div class="dco-board-focus__dialog">
                <div class="dco-board-focus__header">
                    <div class="dco-board-focus__identity">
                        <strong>${escapeHtml(titleText)}</strong>
                        <span class="dco-board-focus__stats">${escapeHtml(statsText)}</span>
                    </div>
                    <div class="dco-board-focus__actions">
                        <button type="button" class="dco-board-focus__fit">${escapeHtml(translate("Fit"))}</button>
                        <div class="dco-board-focus__zoom" role="group" aria-label="${escapeHtml(translate("Zoom the board"))}">
                            <button type="button" data-focus-zoom="out" aria-label="${escapeHtml(translate("Zoom out"))}">−</button>
                            <span class="dco-board-focus__zoom-value">100%</span>
                            <button type="button" data-focus-zoom="in" aria-label="${escapeHtml(translate("Zoom in"))}">+</button>
                        </div>
                        <button type="button" class="dco-board-focus__close" aria-label="${escapeHtml(translate("Close"))}">×</button>
                    </div>
                </div>
                <div class="dco-board-focus__body"></div>
            </div>
        `;
        overlay.querySelector(".dco-board-focus__body").appendChild(clone);
        overlay.addEventListener("click", event => {
            if (event.target === overlay || event.target.closest(".dco-board-focus__close")) {
                closeBoardFocus();
                return;
            }
            if (event.target.closest(".dco-board-focus__fit")) {
                applyFocusZoom(overlay, fitWidth, 1);
                return;
            }
            const zoomButton = event.target.closest("[data-focus-zoom]");
            if (!zoomButton) return;
            const current = Number(overlay.dataset.focusZoom || 1);
            const delta = zoomButton.dataset.focusZoom === "in" ? FOCUS_ZOOM_STEP : -FOCUS_ZOOM_STEP;
            applyFocusZoom(overlay, fitWidth, current + delta);
        });
        document.body.appendChild(overlay);
        document.body.classList.add("dco-board-focus-open");
        const initialZoom = (window.innerWidth || 0) <= 760 ? 1 : FOCUS_INITIAL_ZOOM;
        applyFocusZoom(overlay, fitWidth, initialZoom);
        if ((window.innerWidth || 0) <= 720) bindFocusGestures(overlay, fitWidth);
        overlay.querySelector(".dco-board-focus__close")?.focus();
    }

    function installInteractions(root) {
        if (!root || root._dcoBoardGalleryInteractions) return;
        root.addEventListener("click", event => {
            const trigger = event.target.closest(".dco-board-focus-trigger");
            if (!trigger || !root.contains(trigger)) return;
            const card = trigger.closest(".dco-sheet-card");
            if (!card) return;
            event.preventDefault();
            event.stopPropagation();
            openBoardFocus(card);
        });
        root._dcoBoardGalleryInteractions = true;

        if (!document._dcoBoardFocusEscapeHandler) {
            document.addEventListener("keydown", event => {
                if (event.key === "Escape" && document.querySelector(".dco-board-focus")) {
                    closeBoardFocus();
                }
            });
            document._dcoBoardFocusEscapeHandler = true;
        }
    }

    window.AlmdinaPlanBoardPresenter = Object.freeze({
        layoutBoardGallery,
        installInteractions,
        closeBoardFocus,
        desiredBoardColumns,
        ensureOriginalBoardEdges,
        focusFitWidth,
        bindFocusGestures,
        syncDrawingGuide,
    });
})();
