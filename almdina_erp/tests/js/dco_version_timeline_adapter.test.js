"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/core/door_cutting_order_version_timeline_adapter.js"),
    "utf8"
);
const assets = fs.readFileSync(path.join(root, "frontend_assets.py"), "utf8");
const catalog = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");

assert.match(
    assets,
    /door_cutting_order_version_timeline_adapter\.js/
);
assert.ok(catalog.includes("Finished Length (CM),الطول النهائي للدرفة (سم)"));
assert.ok(catalog.includes("Finished Width (CM),العرض النهائي للدرفة (سم)"));
assert.ok(catalog.includes("Cut Size (CM),مقاس القص (سم)"));
assert.ok(catalog.includes("Board Length (CM),طول اللوح (سم)"));
assert.ok(catalog.includes("door piece no. {0},الدرفة رقم {0}"));
assert.ok(catalog.includes("Order calculation results were updated,تم تحديث نتائج حساب الطلب"));
assert.ok(catalog.includes("Order cost results were updated,تم تحديث نتائج تكلفة الطلب"));
assert.ok(catalog.includes("Order cost inputs were updated,تم تعديل مدخلات تكلفة الطلب"));
assert.ok(catalog.includes("Total door area,إجمالي مساحة الدرف"));
assert.ok(catalog.includes("Board material cost,تكلفة الألواح"));
assert.ok(catalog.includes("from {0} to {1}{2},من {0} إلى {1}{2}"));
assert.ok(
    catalog.includes("Cutting plan settings were updated,تم تعديل إعدادات خطة القص")
);
assert.ok(catalog.includes("Cutting plan was approved,تم اعتماد خطة القص"));
assert.ok(
    catalog.includes("Cutting plan approval was cancelled,تم إلغاء اعتماد خطة القص")
);
assert.ok(
    catalog.includes("Approved cutting plan was superseded,تم استبدال الخطة المعتمدة")
);
assert.ok(
    catalog.includes(
        "Cutting plan approval was invalidated,تم إبطال اعتماد خطة القص"
    )
);
assert.ok(catalog.includes("Cutting plan approval ended,انتهى اعتماد خطة القص"));
assert.ok(catalog.includes("Order was sent to production,تم إرسال الطلب إلى الإنتاج"));
assert.ok(catalog.includes("Work was handed to the next stage,تم تسليم العمل إلى المرحلة التالية"));
assert.ok(catalog.includes("Responsible worker was changed,تم تغيير العامل المسؤول"));
assert.ok(catalog.includes("Saw blade thickness,سماكة الشفرة"));
assert.ok(catalog.includes("Not enabled,غير مفعّل"));
assert.match(source, /ensurePlanSettingsActivity/);
assert.match(source, /buildPlanSettingsTimelineItems/);
assert.match(source, /buildPlanLifecycleActivityHtml/);
assert.match(source, /plan_settings_activity_service\.get_order_plan_settings_activity/);
assert.match(source, /ensureOperationsActivity/);
assert.match(source, /buildOperationsTimelineItems/);
assert.match(source, /order_operations_activity_service\.get_order_operations_activity/);
assert.match(source, /department_status/);
assert.match(source, /sync_order_status/);
assert.match(assets, /door_cutting_order_version_timeline\.css\?v=7/);
assert.match(source, /refreshActivityFooterActors/);
assert.match(source, /data-dco-actor/);
assert.match(source, /dco-version-activity__footer-actor/);
assert.match(source, /ACTIVITY_FILTERS/);
assert.match(source, /Show more events/);
assert.match(source, /before_event_id/);
assert.match(source, /bindActivityPrepareFilter/);
assert.match(source, /ORDER_VERSION_METHOD/);
assert.match(source, /ensureOrderVersionActivity/);
assert.match(source, /buildOrderVersionTimelineItems/);
assert.match(source, /beginCategorySeek/);
assert.match(source, /seekVersionCategoryPage/);
assert.match(source, /collapseDetailBlocks/);
assert.match(source, /frappeWindowVersionNames/);
assert.match(
    source,
    /order_version_activity_service\.get_order_version_activity/
);
assert.ok(catalog.includes("All activity,الكل"));
assert.ok(catalog.includes("Show more events,عرض المزيد من الأحداث"));
assert.ok(catalog.includes("Cutting plans,خطط القص"));
assert.ok(catalog.includes("Production,الإنتاج"));
assert.ok(
    catalog.includes(
        '"Older door, edge banding, and calculation history can be loaded with Show more events.",يمكن تحميل سجل أقدم للدرف والقشاط والحساب عبر «عرض المزيد من الأحداث».'
    )
);
assert.ok(
    catalog.includes("Looking for older matching events…,جارٍ البحث عن أحداث أقدم مطابقة…")
);
assert.ok(catalog.includes("No records for this category.,لا توجد سجلات لهذا التصنيف."));
assert.ok(catalog.includes("Unknown user,مستخدم غير معروف"));
assert.ok(catalog.includes("System,النظام"));
assert.ok(catalog.includes("Version author,مؤلف الإصدار"));
assert.ok(catalog.includes("Show {0} more details,عرض {0} تفاصيل إضافية"));
assert.ok(catalog.includes("Show less details,عرض تفاصيل أقل"));
assert.match(source, /reserveTimelineItemsHeight/);
assert.match(source, /findActivityScrollParent/);
assert.match(source, /shouldShowCategoryEmptyMessage/);
assert.match(source, /No records for this category/);
assert.match(source, /resolveUserDisplayName/);
assert.match(source, /rewriteSystemCommentActor/);
assert.match(source, /rememberActivityUserLabels/);
assert.doesNotMatch(source, /scrollIntoView/);
assert.ok(
    catalog.includes(
        "No matching events in the loaded history yet. Older pages may still contain results.,لا توجد أحداث مطابقة في السجل المحمّل بعد. قد تحتوي الصفحات الأقدم على نتائج."
    )
);
// Commas within a message must remain inside the quoted CSV key.
assert.ok(catalog.includes(
    '"the piece in table row {0} (row order, not the original piece number)",القطعة في الصف {0} (ترتيب الصف وليس رقم الدرفة الأصلي)'
));
assert.ok(catalog.includes(
    `"Comments and messages use Frappe's own timeline loading, including Load More Communications.",تعتمد التعليقات والمراسلات على تحميل Timeline الخاص بـFrappe، بما في ذلك «تحميل المزيد من المراسلات».`
));
assert.ok(catalog.includes("m²,م²"));
assert.match(source, /dco-version-activity--card/);
assert.match(source, /relocateAdapterTimestamp/);
assert.doesNotMatch(source, /hide_timestamp:\s*true/);
assert.match(source, /get_timeline_item/);

const AR = {
    "Finished Length (CM)": "الطول النهائي للدرفة (سم)",
    "Finished Width (CM)": "العرض النهائي للدرفة (سم)",
    "Cut Length (CM)": "طول القص (سم)",
    "Cut Width (CM)": "عرض القص (سم)",
    "Cut Size (CM)": "مقاس القص (سم)",
    Quantity: "العدد",
    "Piece Type": "نوع الدرفة",
    Regular: "عادية",
    "door piece no. {0}": "الدرفة رقم {0}",
    "the piece in table row {0} (row order, not the original piece number)":
        "القطعة في الصف {0} (ترتيب الصف وليس رقم الدرفة الأصلي)",
    "Updated dimensions for {0}": "تم تعديل مقاسات {0}",
    "Updated data for {0}": "تم تعديل بيانات {0}",
    "You updated dimensions for {0}": "عدّلت مقاسات {0}",
    "You updated data for {0}": "عدّلت بيانات {0}",
    "Related calculated results": "نتائج مرتبطة",
    "{0}: {1} ← {2} cm": "{0}: {1} ← {2} سم",
    "{0}: {1} ← {2}": "{0}: {1} ← {2}",
    "{0} × {1} cm": "{0} × {1} سم",
    Size: "المقاس",
    "Previous size": "المقاس السابق",
    "Added {0}": "تمت إضافة {0}",
    "Removed {0}": "تم حذف {0}",
    "You updated data for {0} door pieces": "عدّلت بيانات {0} درف",
    "You added door piece(s)": "أضفت درفة/درف",
    "You removed door piece(s)": "حذفت درفة/درف",
    Version: "الإصدار",
    Yes: "نعم",
    No: "لا",
    "Order calculation results were updated": "تم تحديث نتائج حساب الطلب",
    "Order cost results were updated": "تم تحديث نتائج تكلفة الطلب",
    "Total door area": "إجمالي مساحة الدرف",
    "Total edge meters": "إجمالي أمتار القشاط",
    "Required boards": "عدد الألواح المطلوبة",
    "Waste area": "مساحة الهدر",
    "Waste percent": "نسبة الهدر",
    "Board material cost": "تكلفة الألواح",
    "Cutting cost": "تكلفة القص",
    "Edge banding cost": "تكلفة القشاط",
    "Total planned cost": "التكلفة الإجمالية",
    "from {0} to {1}{2}": "من {0} إلى {1}{2}",
    "m²": "م²",
    m: "م",
    "board(s)": "لوح",
    cm: "سم",
    USD: "دولار",
    "%": "%",
    "Updated data for {0} door pieces": "تم تعديل بيانات {0} درف",
    "Added door pieces": "تمت إضافة درف",
    "Removed door pieces": "تم حذف درف",
    "Updated door pieces": "تم تحديث الدرف",
    "Updated edge banding for {0}": "تم تعديل قشاط {0}",
    "Order default edge banding was changed": "تم تغيير القشاط الافتراضي للطلب",
    "Default edge banding": "القشاط الافتراضي",
    "default edge banding": "قشاط افتراضي",
    "selected edge banding {0}": "قشاط محدد {0}",
    "from default edge banding to {0}": "من قشاط افتراضي إلى {0}",
    "from selected edge banding {0} to default edge banding":
        "من قشاط محدد {0} إلى قشاط افتراضي",
    "Edge banding enabled": "تم تفعيل القشاط",
    "Edge banding disabled": "تم إلغاء القشاط",
    "Right side": "الجهة اليمنى",
    "Left side": "الجهة اليسرى",
    "Top side": "الجهة العلوية",
    "Bottom side": "الجهة السفلية",
    "Edge banding": "القشاط",
    "Add-ons": "الإضافات",
    "Dimensions and piece data": "المقاسات وبيانات الدرفة",
    "Updated add-ons for {0}": "تم تعديل إضافات {0}",
    "Added Double Edge to {0}": "تمت إضافة دبل ضلع لـ {0}",
    "Removed Double Edge from {0}": "تمت إزالة دبل ضلع من {0}",
    "Updated Double Edge sides for {0}": "تم تعديل جهات دبل ضلع لـ {0}",
    "Added Full Door Double to {0}": "تمت إضافة دبل كامل الدرفة لـ {0}",
    "Removed Full Door Double from {0}": "تمت إزالة دبل كامل الدرفة من {0}",
    "Added Liner to {0}": "تمت إضافة لاينر لـ {0}",
    "Removed Liner from {0}": "تمت إزالة اللاينر من {0}",
    "Updated Liner for {0}": "تم تعديل اللاينر لـ {0}",
    "Added Back Groove to {0}": "تمت إضافة فرزة الظهر لـ {0}",
    "Removed Back Groove from {0}": "تمت إزالة فرزة الظهر من {0}",
    "Updated Back Groove for {0}": "تم تعديل فرزة الظهر لـ {0}",
    "Added Recessed Handle Cutout to {0}": "تمت إضافة فرزة المقبض لـ {0}",
    "Removed Recessed Handle Cutout from {0}": "تمت إزالة فرزة المقبض من {0}",
    "Updated Recessed Handle Cutout for {0}": "تم تعديل فرزة المقبض لـ {0}",
    "Double Edge": "دبل ضلع",
    "Full Door Double": "دبل كامل الدرفة",
    Liner: "لاينر",
    "Back Groove": "فرزة الظهر",
    "Recessed Handle Cutout": "فرزة المقبض",
    Sides: "الجهات",
    "Previous sides": "الجهات السابقة",
    Side: "الجهة",
    Width: "العرض",
    Offset: "الإزاحة",
    Start: "البداية",
    Length: "الطول",
    Face: "الوجه",
    "front face": "الوجه الأمامي",
    "back face": "الوجه الخلفي",
    "face not specified": "الوجه غير محدد",
    "all available sides": "جميع الجهات المتاحة",
    "no sides listed": "لا توجد جهات مدرجة",
    "sides could not be interpreted": "تعذر تفسير الجهات",
    "Liner details could not be interpreted from the saved history":
        "تعذر تفسير تفاصيل اللاينر من السجل المحفوظ",
    "Liner settings were updated": "تم تحديث إعدادات اللاينر",
    "added on {0}": "أُضيف على {0}",
    "removed from {0}": "أُزيل من {0}",
    "side from {0} to {1}{2}": "الجهة من {0} إلى {1}{2}",
    "{0} liner path(s)": "{0} مسار/مسارات لاينر",
    enabled: "مفعّل",
    disabled: "ملغى",
    Status: "الحالة",
    "Liner {0}": "لاينر {0}",
    "Cutting plan settings were updated": "تم تعديل إعدادات خطة القص",
    "Cutting plan was approved": "تم اعتماد خطة القص",
    "Cutting plan approval was cancelled": "تم إلغاء اعتماد خطة القص",
    "Cutting plan approval ended": "انتهى اعتماد خطة القص",
    "Approved cutting plan was superseded": "تم استبدال الخطة المعتمدة",
    "Cutting plan approval was invalidated": "تم إبطال اعتماد خطة القص",
    "Approved by": "اعتمدها",
    "Cancelled by": "ألغى الاعتماد",
    "This plan is no longer the approved production plan.":
        "لم تعد هذه الخطة هي خطة الإنتاج المعتمدة.",
    "Approval was cleared automatically because order inputs no longer match this plan.":
        "أُبطل الاعتماد تلقائياً لأن بيانات الطلب لم تعد تطابق هذه الخطة.",
    "System cutting plan": "خطة النظام",
    "Uploaded cutting plan": "الخطة المرفوعة",
    "Board editor cutting plan": "خطة محرر الألواح",
    "Saw blade thickness": "سماكة الشفرة",
    "Cutting margin": "هامش القص",
    "Liner tool diameter": "قطر ريشة اللاينر",
    "Handle recess tool diameter": "قطر ريشة فرزة المقبض",
    "Rear groove tool diameter": "قطر ريشة فرزة الظهر",
    "Deduct edge banding thickness": "خصم سماكة القشاط",
    "Cutting machine type": "نوع آلة القص",
    "Optimization time limit": "المهلة الزمنية للحساب",
    "Board packing algorithm": "خوارزمية توزيع الألواح",
    Enabled: "مفعّل",
    "Not enabled": "غير مفعّل",
    empty: "فارغ",
    sec: "ث",
    mm: "مم",
    "CNC Router": "راوتر CNC",
    "Auto Pro": "تلقائي متقدم - الأفضل للاستخدام اليومي",
    Revision: "رقم المراجعة",
    "Order was sent to production": "تم إرسال الطلب إلى الإنتاج",
    "Production route": "مسار الإنتاج",
    "First stage": "أول مرحلة",
    "Assigned worker": "العامل المسؤول",
    "Work started on stage {0}": "بدأ العمل على مرحلة {0}",
    "Responsible worker": "العامل المسؤول",
    "Stage {0} was completed": "اكتملت مرحلة {0}",
    "Next stage": "المرحلة التالية",
    "Completed by": "أنهاها",
    "Order became ready for delivery": "أصبح الطلب جاهزاً للتسليم",
    "Completed stage": "المرحلة المكتملة",
    "Work was handed to the next stage": "تم تسليم العمل إلى المرحلة التالية",
    "Receiving stage": "المرحلة المستلمة",
    "Receiving worker": "العامل المستلم",
    "Responsible worker was changed": "تم تغيير العامل المسؤول",
    Stage: "المرحلة",
    "Work was returned to an earlier stage": "تمت إعادة العمل إلى مرحلة سابقة",
    Reason: "السبب",
    "Production stage was cancelled": "تم إلغاء مرحلة الإنتاج",
    "Stage {0} was paused": "تم إيقاف مرحلة {0} مؤقتاً",
    "Stage {0} was resumed": "تم استئناف مرحلة {0}",
    "Production stage {0} was created": "تم إنشاء مرحلة الإنتاج {0}",
    "Production stage": "مرحلة الإنتاج",
    "All activity": "الكل",
    Doors: "الدرف",
    "Edge banding and add-ons": "القشاط والإضافات",
    "Calculation and cost": "الحساب والتكلفة",
    "Cutting plans": "خطط القص",
    Production: "الإنتاج",
    "Comments and messages": "التعليقات والمراسلات",
    "Activity filters": "تصفية سجل النشاط",
    "Show more events": "عرض المزيد من الأحداث",
    "Loading…": "جارٍ التحميل…",
    "Retry loading older events": "إعادة محاولة تحميل الأحداث الأقدم",
    "Older door, edge banding, and calculation history can be loaded with Show more events.":
        "يمكن تحميل سجل أقدم للدرف والقشاط والحساب عبر «عرض المزيد من الأحداث».",
    "Unknown user": "مستخدم غير معروف",
    System: "النظام",
    "Version author": "مؤلف الإصدار",
    "Comments and messages use Frappe's own timeline loading, including Load More Communications.":
        "تعتمد التعليقات والمراسلات على تحميل Timeline الخاص بـFrappe، بما في ذلك «تحميل المزيد من المراسلات».",
};

function applyMessage(message, replace) {
    let out = String(message || "");
    (replace || []).forEach((value, index) => {
        out = out.replace(new RegExp(`\\{${index}\\}`, "g"), String(value));
    });
    return out;
}

function createSandbox(options = {}) {
    const deniedFinancial = new Set(options.deniedFinancial || []);
    const hiddenFields = new Set(options.hiddenFields || []);
    const formHandlers = {};
    const window = {
        __,
        cur_frm: null,
        AlmdinaDcoVersionTimelineAdapter: null,
    };

    function __(message, replace) {
        const mapped = AR[message] || message;
        return applyMessage(mapped, replace);
    }

    const frappe = {
        ui: {
            form: {
                on(doctype, handlers) {
                    formHandlers[doctype] = Object.assign(formHandlers[doctype] || {}, handlers);
                },
            },
        },
        meta: {
            get_docfield(doctype, fieldname) {
                if (hiddenFields.has(`${doctype}:${fieldname}`)) {
                    return { fieldname, hidden: 1, show_on_timeline: 0, permlevel: 0, parent: doctype };
                }
                if (deniedFinancial.has(fieldname) || /_usd$|rate|cost|price/i.test(fieldname)) {
                    return {
                        fieldname,
                        hidden: 0,
                        show_on_timeline: 0,
                        permlevel: fieldname.includes("usd") || /cost|price|rate/i.test(fieldname) ? 1 : 0,
                        parent: doctype,
                        label: fieldname,
                    };
                }
                return {
                    fieldname,
                    hidden: 0,
                    show_on_timeline: 0,
                    permlevel: 0,
                    parent: doctype,
                    label: fieldname,
                };
            },
        },
        perm: {
            get_field_display_status(df) {
                if (!df) return "None";
                if (df.hidden && !df.show_on_timeline) return "None";
                if ((df.permlevel || 0) > 0 && options.blockPermlevel) return "None";
                if (deniedFinancial.has(df.fieldname)) return "None";
                return "Write";
            },
        },
        utils: {
            escape_html(value) {
                return String(value ?? "")
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")
                    .replace(/"/g, "&quot;")
                    .replace(/'/g, "&#39;");
            },
            get_form_link(doctype, name, html, label) {
                if (!html) return `/app/${doctype}/${name}`;
                return `<a href="/app/${doctype}/${name}">${label}</a>`;
            },
            is_current_user(user) {
                return user === "Administrator" || user === "me@example.com";
            },
            icon(name) {
                return `<svg data-icon="${name}"></svg>`;
            },
        },
        datetime: {
            str_to_user(value) {
                return `ABS:${value}`;
            },
        },
        boot: { user: {} },
        defaults: {
            is_enabled() {
                return false;
            },
        },
        user_info(user) {
            return { fullname: user === "me@example.com" ? "Me" : user };
        },
        call(opts) {
            if (typeof options.onCall === "function") {
                return options.onCall(opts);
            }
            return null;
        },
    };

    if (options.viewCosts === false) {
        window.AlmdinaPermissions = {
            canDocument() {
                return false;
            },
            can() {
                return false;
            },
        };
    } else if (options.viewCosts === true) {
        window.AlmdinaPermissions = {
            canDocument(_frm, capability) {
                return capability === "view_costs";
            },
            can(capability) {
                return capability === "view_costs";
            },
        };
    }

    // Mirror Frappe pretty_date.comment_when HTML (trusted helper output).
    function comment_when(creation) {
        return `<span class="frappe-timestamp" data-timestamp="${creation}" title="ABS:${creation}">قبل 30 دقيقة</span>`;
    }

    window.frappe = frappe;
    window.comment_when = comment_when;
    window.setTimeout = setTimeout;
    window.clearTimeout = clearTimeout;
    window.requestAnimationFrame = (callback) => setTimeout(callback, 0);
    const sandbox = {
        window,
        frappe,
        console,
        __,
        comment_when,
        setTimeout,
        clearTimeout,
        requestAnimationFrame: window.requestAnimationFrame,
    };
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox);
    return {
        api: sandbox.window.AlmdinaDcoVersionTimelineAdapter,
        formHandlers,
        frappe,
        window: sandbox.window,
        comment_when,
        __,
    };
}

function assembleLikeFrappe(item, commentWhenFn) {
    let html = `<div class="timeline-content">${item.content}`;
    if (!item.hide_timestamp && !item.is_card) {
        html += `<span> · ${commentWhenFn(item.creation)}</span>`;
    }
    return `${html}</div>`;
}

/** Minimal DOM enough to exercise relocateAdapterTimestamp without jsdom. */
function createMiniDocument() {
    class MiniNode {
        constructor() {
            this.childNodes = [];
            this.parentNode = null;
            this.ownerDocument = null;
            this.nodeType = 1;
        }
        appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = this;
            child.ownerDocument = this.ownerDocument;
            this.childNodes.push(child);
            return child;
        }
        removeChild(child) {
            const idx = this.childNodes.indexOf(child);
            if (idx >= 0) {
                this.childNodes.splice(idx, 1);
                child.parentNode = null;
            }
            return child;
        }
        get children() {
            return this.childNodes.filter((node) => node.nodeType === 1);
        }
        get textContent() {
            if (this.nodeType === 3) return this.nodeValue || "";
            return this.childNodes.map((node) => node.textContent).join("");
        }
        set textContent(value) {
            this.childNodes = [];
            const text = String(value ?? "");
            if (text) this.appendChild(this.ownerDocument.createTextNode(text));
        }
    }

    class MiniText extends MiniNode {
        constructor(value) {
            super();
            this.nodeType = 3;
            this.nodeValue = String(value ?? "");
            this.tagName = undefined;
        }
        get textContent() {
            return this.nodeValue;
        }
    }

    class MiniEl extends MiniNode {
        constructor(tag) {
            super();
            this.tagName = String(tag).toUpperCase();
            this.className = "";
            this.attrs = {};
            const self = this;
            this.classList = {
                contains(name) {
                    return String(self.className)
                        .split(/\s+/)
                        .filter(Boolean)
                        .includes(name);
                },
            };
        }
        setAttribute(key, value) {
            this.attrs[key] = String(value);
        }
        getAttribute(key) {
            return Object.prototype.hasOwnProperty.call(this.attrs, key)
                ? this.attrs[key]
                : null;
        }
        removeAttribute(key) {
            delete this.attrs[key];
        }
        closest(selector) {
            let node = this;
            const want = String(selector || "").replace(/^\./, "");
            while (node) {
                if (node.classList && node.classList.contains(want)) return node;
                node = node.parentElement || node.parentNode;
            }
            return null;
        }
        querySelector(selector) {
            if (selector !== ".frappe-timestamp") return null;
            const stack = [...this.children];
            while (stack.length) {
                const node = stack.shift();
                if (node.classList && node.classList.contains("frappe-timestamp")) {
                    return node;
                }
                stack.push(...node.children);
            }
            return null;
        }
        set innerHTML(html) {
            this.childNodes = [];
            const marker = this.ownerDocument.createElement("span");
            marker.setAttribute("data-inner-html", String(html ?? ""));
            this.appendChild(marker);
        }
    }

    const doc = {
        createElement(tag) {
            const el = new MiniEl(tag);
            el.ownerDocument = doc;
            return el;
        },
        createTextNode(value) {
            const node = new MiniText(value);
            node.ownerDocument = doc;
            return node;
        },
    };
    return doc;
}

function versionDoc(data, overrides = {}) {
    return Object.assign(
        {
            name: "VER-1",
            owner: "me@example.com",
            creation: "2026-01-01 10:00:00",
            data: JSON.stringify(data),
        },
        overrides
    );
}

function frmWithPieces(pieces) {
    return {
        doctype: "Door Cutting Order",
        docname: "DCO-1",
        doc: { name: "DCO-1", pieces },
        perm: [{ read: 1, write: 1 }],
        timeline: null,
    };
}

const { api } = createSandbox();

// 1) Single length change
{
    const frm = frmWithPieces([{ name: "row-a", piece_no: 3, width_cm: 55, length_cm: 120 }]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                ["pieces", 0, "row-a", [["length_cm", 111, 120]]],
            ],
        }),
        frm
    )[0];
    assert.match(html, /تم تعديل مقاسات الدرفة رقم 3/);
    assert.match(html, /الطول النهائي للدرفة \(سم\)/);
    assert.match(html, /من .*111.* إلى .*120/);
    assert.match(html, /سم/);
    assert.doesNotMatch(html, /الإصدار/);
    assert.doesNotMatch(html, /<ul|<li/i);
    assert.doesNotMatch(html, /الصف #/);
    assert.match(html, /dco-version-activity--card/);
    assert.match(html, /data-dco-activity-card="1"/);
    assert.match(html, /data-icon="pencil"/);
    assert.doesNotMatch(html, /dco-version-activity__footer/);
    assert.doesNotMatch(html, /&lt;span class="frappe-timestamp/);
    assert.doesNotMatch(html, /frappe-timestamp/);
}

// 2) Length + width same piece
{
    const frm = frmWithPieces([{ name: "row-a", piece_no: 3 }]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                [
                    "pieces",
                    0,
                    "row-a",
                    [
                        ["length_cm", 111, 120],
                        ["width_cm", 55, 60],
                    ],
                ],
            ],
        }),
        frm
    )[0];
    assert.match(html, /الدرفة رقم 3/);
    assert.match(html, /من .*111.* إلى .*120/);
    assert.match(html, /من .*55.* إلى .*60/);
}

// 3) Qty only => data title, not dimensions
{
    const frm = frmWithPieces([{ name: "row-a", piece_no: 2 }]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", [["qty", 2, 3]]]],
        }),
        frm
    )[0];
    assert.match(html, /تم تعديل بيانات الدرفة رقم 2/);
    assert.match(html, /العدد/);
    assert.match(html, /من .*2.* إلى .*3/);
    assert.doesNotMatch(html, /مقاسات/);
}

// 4) Three pieces in one save
{
    const frm = frmWithPieces([
        { name: "r1", piece_no: 1 },
        { name: "r2", piece_no: 5 },
        { name: "r3", piece_no: 9 },
    ]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                ["pieces", 0, "r1", [["length_cm", 10, 11]]],
                ["pieces", 1, "r2", [["width_cm", 20, 21]]],
                ["pieces", 2, "r3", [["qty", 1, 2]]],
            ],
        }),
        frm
    )[0];
    assert.match(html, /تم تعديل بيانات 3 درف/);
    assert.match(html, /الدرفة رقم 1/);
    assert.match(html, /الدرفة رقم 5/);
    assert.match(html, /الدرفة رقم 9/);
}

// 5) Added piece uses historical dict
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            added: [
                [
                    "pieces",
                    {
                        name: "new-row",
                        piece_no: 14,
                        width_cm: 55,
                        length_cm: 100,
                        qty: 2,
                        piece_type: "Regular",
                    },
                ],
            ],
        }),
        frmWithPieces([])
    )[0];
    assert.match(html, /تمت إضافة الدرفة رقم 14/);
    assert.doesNotMatch(html, /أضفت درفة/);
    assert.doesNotMatch(html, /الإصدار/);
    assert.match(html, /100 × 55 سم/);
    assert.match(html, /العدد/);
    assert.match(html, />2</);
    assert.match(html, /عادية/);
}

// 6) Removed piece never reads live doc
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            removed: [
                [
                    "pieces",
                    { name: "gone", piece_no: 14, width_cm: 55, length_cm: 100, qty: 2 },
                ],
            ],
        }),
        frmWithPieces([{ name: "other", piece_no: 99 }])
    )[0];
    assert.match(html, /تم حذف الدرفة رقم 14/);
    assert.match(html, /المقاس السابق/);
    assert.match(html, /100 × 55 سم/);
    assert.doesNotMatch(html, /الدرفة رقم 99/);
}

// 7+8) row_index differs from piece_no; prefer piece_no from current name match
{
    const frm = frmWithPieces([
        { name: "row-z", piece_no: 7 },
        { name: "row-a", piece_no: 3 },
    ]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", [["length_cm", 1, 2]]]],
        }),
        frm
    )[0];
    assert.match(html, /الدرفة رقم 3/);
    assert.doesNotMatch(html, /الدرفة رقم 1/);
}

// Fallback when identity cannot be proven
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 4, "missing-row", [["length_cm", 1, 2]]]],
        }),
        frmWithPieces([])
    )[0];
    assert.match(html, /القطعة في الصف 5/);
    assert.match(html, /ترتيب الصف وليس رقم الدرفة الأصلي/);
}

// 9) Derived cut size is secondary
{
    const frm = frmWithPieces([{ name: "row-a", piece_no: 3 }]);
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                [
                    "pieces",
                    0,
                    "row-a",
                    [
                        ["length_cm", 111, 120],
                        ["cut_length_cm", 110.8, 119.8],
                        ["cut_size_label", "110.8×55", "119.8×55"],
                    ],
                ],
            ],
        }),
        frm
    )[0];
    assert.match(html, /تم تعديل مقاسات الدرفة رقم 3/);
    assert.match(html, /نتائج مرتبطة/);
    assert.match(html, /طول القص \(سم\)/);
    assert.match(html, /من .*110\.8.* إلى .*119\.8/);
}

// 10) Mixed version keeps parent changes via strip + original
{
    const { api: localApi } = createSandbox();
    const timeline = {
        frm: frmWithPieces([{ name: "row-a", piece_no: 3 }]),
        doc_info: {
            versions: [
                versionDoc({
                    changed: [["customer", "Old Co", "New Co"]],
                    row_changed: [["pieces", 0, "row-a", [["length_cm", 10, 11]]]],
                }),
            ],
        },
    };
    let sawFiltered = null;
    const original = function () {
        sawFiltered = JSON.parse(this.doc_info.versions[0].data);
        return [{ creation: "2026-01-01 10:00:00", content: "PARENT_CHANGE_CUSTOMER" }];
    };
    const items = localApi.augmentVersionTimeline(timeline, original.bind(timeline));
    assert.equal(sawFiltered.row_changed.length, 0);
    assert.equal(JSON.stringify(sawFiltered.changed), JSON.stringify([["customer", "Old Co", "New Co"]]));
    assert.equal(items.length, 2);
    assert.equal(items[0].content, "PARENT_CHANGE_CUSTOMER");
    assert.match(items[1].content, /الدرفة رقم 3/);
    assert.equal(items[1].hide_timestamp, undefined);
    assert.doesNotMatch(items[1].content, /dco-version-activity__footer/);
}

// 11) Financial child fields hidden when permlevel blocked
{
    const { api: localApi } = createSandbox({ blockPermlevel: true, deniedFinancial: ["edge_cost_usd"] });
    const html = localApi.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                [
                    "pieces",
                    0,
                    "row-a",
                    [
                        ["length_cm", 10, 11],
                        ["edge_cost_usd", 1, 2],
                    ],
                ],
            ],
        }),
        frmWithPieces([{ name: "row-a", piece_no: 1 }])
    )[0];
    assert.match(html, /الدرفة رقم 1/);
    assert.doesNotMatch(html, /edge_cost_usd|1 ← 2/);
}

// 12) XSS escaping
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                ["pieces", 0, "row-a", [["notes", "safe", '<img src=x onerror="alert(1)">']]],
            ],
        }),
        frmWithPieces([{ name: "row-a", piece_no: 1 }])
    )[0];
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;img src=x onerror=/);
}

// 13) Legacy version shape still parses
{
    const legacy = api.buildPieceContentsForVersion(
        {
            name: "VER-OLD",
            owner: "me@example.com",
            creation: "2020-01-01",
            data: JSON.stringify({
                row_changed: [["pieces", 2, "legacy-row", [["width_cm", "40", "41"]]]],
            }),
        },
        frmWithPieces([{ name: "legacy-row", piece_no: 8 }])
    )[0];
    assert.match(legacy, /الدرفة رقم 8/);
}

// 14) Mount is idempotent and does not duplicate wrappers
{
    const { api: localApi, formHandlers } = createSandbox();
    let refreshCount = 0;
    let callCount = 0;
    const timeline = {
        get_version_timeline_contents() {
            callCount += 1;
            return [{ creation: "t", content: "base" }];
        },
        refresh() {
            refreshCount += 1;
        },
    };
    const frm = Object.assign(frmWithPieces([]), { timeline });
    assert.equal(localApi.mount(frm), true);
    assert.equal(localApi.mount(frm), true);
    assert.equal(refreshCount, 1);
    const first = frm.timeline.get_version_timeline_contents;
    localApi.mount(frm);
    assert.equal(frm.timeline.get_version_timeline_contents, first);
    assert.ok(formHandlers["Door Cutting Order"].refresh);
    assert.ok(formHandlers["Door Cutting Order"].timeline_refresh);
}

// 15) Non-version timeline sources remain untouched by adapter API
{
    // Adapter only replaces get_version_timeline_contents; comments stay with FormTimeline.
    assert.equal(typeof api.mount, "function");
    assert.ok(!("get_comment_timeline_contents" in api));
}

// 16) Building messages does not mutate frm.doc / dirty markers
{
    const frm = frmWithPieces([{ name: "row-a", piece_no: 3, length_cm: 10 }]);
    frm.doc.__unsaved = 0;
    const snapshot = JSON.stringify(frm.doc);
    api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", [["length_cm", 10, 11]]]],
        }),
        frm
    );
    assert.equal(JSON.stringify(frm.doc), snapshot);
    assert.equal(frm.doc.__unsaved, 0);
}

// 17) English messages when translations are absent
{
    const english = createSandbox();
    // Override __ to identity for English assertions.
    english.window.__ = (message, replace) => applyMessage(message, replace);
    // Reload API against identity translator by reusing builder helpers through a fresh sandbox is heavy;
    // instead assert source strings remain English keys in the adapter file.
    assert.match(source, /Updated dimensions for \{0\}/);
    assert.match(source, /door piece no\. \{0\}/);
    assert.match(source, /Related calculated results/);
    assert.doesNotMatch(source, /تم تعديل مقاسات الدرفة/);
}

// Strip helper keeps other child tables
{
    const stripped = api.stripPiecesFromData({
        changed: [["customer", "A", "B"]],
        row_changed: [
            ["pieces", 0, "r1", [["qty", 1, 2]]],
            ["other_table", 0, "x", [["a", 1, 2]]],
        ],
        added: [["pieces", { piece_no: 1 }], ["other_table", { name: "z" }]],
        removed: [["pieces", { piece_no: 2 }]],
    });
    assert.equal(stripped.row_changed.length, 1);
    assert.equal(stripped.row_changed[0][0], "other_table");
    assert.equal(stripped.added.length, 1);
    assert.equal(stripped.removed.length, 0);
    assert.equal(JSON.stringify(stripped.changed[0]), JSON.stringify(["customer", "A", "B"]));
}

function operationalHtml(changed, sandboxOptions) {
    const local = createSandbox(sandboxOptions || {});
    const result = local.api.buildOperationalResultMessage(
        versionDoc({ changed }),
        frmWithPieces([]),
        { changed }
    );
    return result;
}

function financialHtml(changed, sandboxOptions) {
    const local = createSandbox(sandboxOptions || {});
    const result = local.api.buildFinancialResultMessage(
        versionDoc({ changed }),
        frmWithPieces([]),
        { changed }
    );
    return result;
}

// Phase 2 — operational results
{
    const onlyArea = operationalHtml([["total_area_m2", 31.35, 31.278]]);
    assert.match(onlyArea.html, /تم تحديث نتائج حساب الطلب/);
    assert.match(onlyArea.html, /إجمالي مساحة الدرف/);
    assert.match(onlyArea.html, /من .*31\.35.* إلى .*31\.278/);
    assert.doesNotMatch(onlyArea.html, /الإصدار/);
    assert.doesNotMatch(onlyArea.html, /<ul|<li/i);
    assert.equal(JSON.stringify(onlyArea.claimed), JSON.stringify(["total_area_m2"]));
}

{
    const onlyEdge = operationalHtml([["total_edge_meters", 45.249, 45.289]]);
    assert.match(onlyEdge.html, /إجمالي أمتار القشاط/);
    assert.match(onlyEdge.html, /من .*45\.249.* إلى .*45\.289/);
}

{
    const onlyBoards = operationalHtml([["required_boards", 12, 13]]);
    assert.match(onlyBoards.html, /عدد الألواح المطلوبة/);
    assert.match(onlyBoards.html, /من .*12.* إلى .*13/);
}

{
    const onlyWaste = operationalHtml([["waste_area_m2", 3.738, 3.701]]);
    assert.match(onlyWaste.html, /مساحة الهدر/);
    assert.match(onlyWaste.html, /من .*3\.738.* إلى .*3\.701/);
}

{
    const onlyPercent = operationalHtml([["waste_percent", 10.5, 11.2]]);
    assert.match(onlyPercent.html, /نسبة الهدر/);
    assert.match(onlyPercent.html, /من .*10\.5.* إلى .*11\.2/);
}

{
    const allFive = operationalHtml([
        ["waste_percent", 1, 2],
        ["total_area_m2", 31.35, 31.278],
        ["required_boards", 12, 13],
        ["waste_area_m2", 3.738, 3.701],
        ["total_edge_meters", 45.249, 45.289],
    ]);
    assert.match(allFive.html, /تم تحديث نتائج حساب الطلب/);
    const areaAt = allFive.html.indexOf("إجمالي مساحة الدرف");
    const edgeAt = allFive.html.indexOf("إجمالي أمتار القشاط");
    const boardsAt = allFive.html.indexOf("عدد الألواح المطلوبة");
    const wasteAt = allFive.html.indexOf("مساحة الهدر");
    const percentAt = allFive.html.indexOf("نسبة الهدر");
    assert.ok(areaAt < edgeAt && edgeAt < boardsAt && boardsAt < wasteAt && wasteAt < percentAt);
    assert.equal(allFive.claimed.length, 5);
    assert.equal(allFive.html.split("إجمالي مساحة الدرف").length - 1, 1);
}

{
    const fromZero = operationalHtml([["required_boards", 0, 4]]);
    assert.match(fromZero.html, /من .*0.* إلى .*4/);
    const toZero = operationalHtml([["waste_area_m2", 1.5, 0]]);
    assert.match(toZero.html, /من .*1\.5.* إلى .*0/);
}

{
    const decimals = operationalHtml([
        ["total_area_m2", 0.0001, 12345.6789],
    ]);
    assert.match(decimals.html, /من .*0\.0001.* إلى .*12345\.6789/);
}

// Phase 2 — financial results
{
    const boards = financialHtml([["mdf_cost_usd", 50, 55]], { viewCosts: true });
    assert.match(boards.html, /تم تحديث نتائج تكلفة الطلب/);
    assert.match(boards.html, /تكلفة الألواح/);
    assert.match(boards.html, /من .*50.* إلى .*55/);
}

{
    const total = financialHtml([["total_cost_usd", 85, 95]], { viewCosts: true });
    assert.match(total.html, /التكلفة الإجمالية/);
    assert.match(total.html, /من .*85.* إلى .*95/);
}

{
    const many = financialHtml(
        [
            ["edge_cost_usd", 15, 17],
            ["mdf_cost_usd", 50, 55],
            ["total_cost_usd", 85, 95],
            ["cutting_cost_usd", 20, 23],
        ],
        { viewCosts: true }
    );
    const mdfAt = many.html.indexOf("تكلفة الألواح");
    const cutAt = many.html.indexOf("تكلفة القص");
    const edgeAt = many.html.indexOf("تكلفة القشاط");
    const totalAt = many.html.indexOf("التكلفة الإجمالية");
    assert.ok(mdfAt < cutAt && cutAt < edgeAt && edgeAt < totalAt);
    assert.equal(many.claimed.length, 4);
}

{
    const allowed = financialHtml([["mdf_cost_usd", 1, 2]], { viewCosts: true });
    assert.ok(allowed.html);
    const denied = financialHtml([["mdf_cost_usd", 1, 2]], { viewCosts: false });
    assert.equal(denied.html, null);
    assert.equal(JSON.stringify(denied.claimed), JSON.stringify([]));
    assert.doesNotMatch(String(denied.html), /تم تحديث نتائج تكلفة الطلب/);
}

{
    const hidden = financialHtml([["mdf_cost_usd", 1, 2]], {
        viewCosts: true,
        hiddenFields: ["Door Cutting Order:mdf_cost_usd"],
    });
    assert.equal(hidden.html, null);
}

{
    const blocked = financialHtml([["total_cost_usd", 1, 2]], {
        viewCosts: true,
        blockPermlevel: true,
    });
    assert.equal(blocked.html, null);
}

// Manual rates stay outside financial grouping and remain for the original builder.
{
    const { api: localApi } = createSandbox({ viewCosts: true });
    const data = {
        changed: [
            ["board_rate_usd", 10, 12],
            ["mdf_cost_usd", 50, 55],
        ],
    };
    const financial = localApi.buildFinancialResultMessage(versionDoc(data), frmWithPieces([]), data);
    assert.equal(JSON.stringify(financial.claimed), JSON.stringify(["mdf_cost_usd"]));
    const stripped = localApi.stripAdaptedPresentationFields(data, financial.claimed);
    assert.equal(stripped.changed.length, 1);
    assert.equal(stripped.changed[0][0], "board_rate_usd");
}

// Phase 2 integration — piece + operational + financial + other parent
{
    const { api: localApi } = createSandbox({ viewCosts: true });
    const timeline = {
        frm: frmWithPieces([{ name: "row-a", piece_no: 3 }]),
        doc_info: {
            versions: [
                versionDoc({
                    changed: [
                        ["customer", "Old Co", "New Co"],
                        ["total_area_m2", 10, 11],
                        ["mdf_cost_usd", 50, 55],
                        ["board_rate_usd", 8, 9],
                    ],
                    row_changed: [["pieces", 0, "row-a", [["length_cm", 10, 11]]]],
                }),
            ],
        },
    };
    let sawFiltered = null;
    const original = function () {
        sawFiltered = JSON.parse(this.doc_info.versions[0].data);
        return [{ creation: "2026-01-01 10:00:00", content: "PARENT_LEFTOVER" }];
    };
    const items = localApi.augmentVersionTimeline(timeline, original.bind(timeline));
    assert.equal(sawFiltered.row_changed.length, 0);
    assert.equal(sawFiltered.changed.map((row) => row[0]).sort().join(","), "customer");
    assert.equal(items.length, 5);
    assert.equal(items[0].content, "PARENT_LEFTOVER");
    assert.match(items[1].content, /الدرفة رقم 3/);
    assert.match(items[2].content, /تم تحديث نتائج حساب الطلب/);
    assert.match(items[3].content, /Order cost inputs were updated|تم تعديل مدخلات تكلفة الطلب/);
    assert.match(items[4].content, /تم تحديث نتائج تكلفة الطلب/);
    assert.equal(items.filter((item) => String(item.content).includes("total_area_m2")).length, 0);
    assert.equal(items.filter((item) => String(item.content).includes("تم تحديث نتائج حساب الطلب")).length, 1);
    assert.equal(items[1].hide_timestamp, undefined);
    assert.equal(items[2].hide_timestamp, undefined);
    assert.equal(items[3].hide_timestamp, undefined);
    assert.equal(items[4].hide_timestamp, undefined);
    assert.match(items[2].content, /data-icon="calculator"/);
    assert.match(items[3].content, /data-icon="receipt"/);
    assert.match(items[4].content, /data-icon="receipt"/);
    assert.equal(items.filter((item) => String(item.content).includes("dco-version-activity__footer")).length, 0);
}

// Frappe-like assembly must keep timestamp as real HTML (never escaped text)
{
    const { api: localApi, comment_when } = createSandbox();
    const frm = frmWithPieces([{ name: "row-a", piece_no: 3 }]);
    const content = localApi.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", [["length_cm", 10, 11]]]],
        }),
        frm
    )[0];
    const item = { creation: "2026-01-01 10:00:00", content };
    const assembled = assembleLikeFrappe(item, comment_when);
    assert.match(assembled, /<span class="frappe-timestamp"/);
    assert.match(assembled, /data-timestamp="2026-01-01 10:00:00"/);
    assert.match(assembled, /قبل 30 دقيقة/);
    assert.doesNotMatch(assembled, /&lt;span class="frappe-timestamp/);
    assert.doesNotMatch(assembled, /&lt;span class=&quot;frappe-timestamp/);
    assert.match(assembled, /dco-version-activity--card/);
}

// DOM relocate moves the real .frappe-timestamp node into the card footer
{
    const { api: localApi, window: sandboxWindow } = createSandbox();
    sandboxWindow.cur_frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-1" },
        _dcoActivityUserLabels: {
            orderName: "DCO-1",
            map: { "me@example.com": "أحمد محمد" },
        },
    };
    const doc = createMiniDocument();
    const itemEl = doc.createElement("div");
    itemEl.className = "timeline-item";
    const contentEl = doc.createElement("div");
    contentEl.className = "timeline-content";
    itemEl.appendChild(contentEl);

    const cardEl = doc.createElement("div");
    cardEl.className = "dco-version-activity dco-version-activity--card";
    cardEl.setAttribute("data-dco-actor", "me@example.com");
    cardEl.setAttribute("data-dco-actor-kind", "user");
    contentEl.appendChild(cardEl);

    const stampWrap = doc.createElement("span");
    stampWrap.appendChild(doc.createTextNode(" · "));
    const ts = doc.createElement("span");
    ts.className = "frappe-timestamp";
    ts.setAttribute("data-timestamp", "2026-01-01 10:00:00");
    ts.setAttribute("title", "ABS:2026-01-01 10:00:00");
    ts.textContent = "قبل 30 دقيقة";
    stampWrap.appendChild(ts);
    contentEl.appendChild(stampWrap);

    assert.equal(localApi.relocateAdapterTimestamp(itemEl), true);
    assert.equal(contentEl.children.length, 1);
    assert.equal(contentEl.children[0], cardEl);
    const footer = cardEl.children[cardEl.children.length - 1];
    assert.ok(footer);
    assert.equal(footer.className, "dco-version-activity__footer");
    assert.equal(ts.parentNode, footer);
    assert.equal(ts.getAttribute("data-timestamp"), "2026-01-01 10:00:00");
    assert.equal(ts.textContent, "قبل 30 دقيقة");
    assert.match(footer.textContent, /أحمد محمد/);
    assert.match(footer.textContent, /·/);
    assert.doesNotMatch(footer.textContent, /me@example\.com/);
    assert.doesNotMatch(footer.textContent, /&lt;span/);
    assert.equal(localApi.relocateAdapterTimestamp(itemEl), false);
}

// Absolute datetime path (no .frappe-timestamp) still becomes footer text once
{
    const { api: localApi } = createSandbox();
    const doc = createMiniDocument();
    const itemEl = doc.createElement("div");
    itemEl.className = "timeline-item";
    const contentEl = doc.createElement("div");
    contentEl.className = "timeline-content";
    itemEl.appendChild(contentEl);
    const cardEl = doc.createElement("div");
    cardEl.className = "dco-version-activity--card";
    contentEl.appendChild(cardEl);
    const stampWrap = doc.createElement("span");
    stampWrap.textContent = " · 01-01-2026 10:00:00";
    contentEl.appendChild(stampWrap);

    assert.equal(localApi.relocateAdapterTimestamp(itemEl), true);
    const footer = cardEl.children[cardEl.children.length - 1];
    assert.equal(footer.className, "dco-version-activity__footer");
    assert.match(footer.textContent, /01-01-2026 10:00:00/);
    assert.doesNotMatch(footer.textContent, /·/);
    assert.equal(contentEl.children.length, 1);
}

// XSS in operational values
{
    const xss = operationalHtml([["total_area_m2", '<img src=x onerror="alert(1)">', "2"]]);
    assert.doesNotMatch(xss.html, /<img src=x/);
    assert.match(xss.html, /&lt;img src=x onerror=/);
}

// Dirty state unchanged for result builders
{
    const frm = frmWithPieces([]);
    frm.doc.__unsaved = 0;
    const snapshot = JSON.stringify(frm.doc);
    api.buildOperationalResultMessage(
        versionDoc({ changed: [["required_boards", 1, 2]] }),
        frm,
        { changed: [["required_boards", 1, 2]] }
    );
    api.buildFinancialResultMessage(
        versionDoc({ changed: [["total_cost_usd", 1, 2]] }),
        frm,
        { changed: [["total_cost_usd", 1, 2]] }
    );
    assert.equal(JSON.stringify(frm.doc), snapshot);
    assert.equal(frm.doc.__unsaved, 0);
}

assert.match(source, /Order calculation results were updated/);
assert.match(source, /Order cost results were updated/);
assert.doesNotMatch(source, /تم تحديث نتائج حساب الطلب/);
assert.doesNotMatch(source, /translate\(\"Version\"\)/);
assert.match(source, /linkifyHeading/);
assert.match(source, /from \{0\} to \{1\}\{2\}/);
assert.match(source, /ACTIVITY_CHILD_ALLOWLIST/);
assert.match(source, /buildDefaultEdgeTypeMessage/);
assert.ok(catalog.includes("Updated edge banding for {0},تم تعديل قشاط {0}"));
assert.ok(catalog.includes("Order default edge banding was changed,تم تغيير القشاط الافتراضي للطلب"));
assert.ok(catalog.includes("Added Double Edge to {0},تمت إضافة دبل ضلع لـ {0}"));
assert.ok(catalog.includes("Added Liner to {0},تمت إضافة لاينر لـ {0}"));

function pieceEditHtml(changes, frmPieces) {
    const frm = frmWithPieces(frmPieces || [{ name: "row-a", piece_no: 5 }]);
    return api.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", changes]],
        }),
        frm
    )[0];
}

// Phase 3.1 — enable edge on one side
{
    const html = pieceEditHtml([["edge_long_right", 0, 1]]);
    assert.match(html, /تم تعديل قشاط الدرفة رقم 5/);
    assert.match(html, /الجهة اليمنى/);
    assert.match(html, /تم تفعيل القشاط/);
}

// Phase 3.1 — disable edge
{
    const html = pieceEditHtml([["edge_width_top", 1, 0]]);
    assert.match(html, /الجهة العلوية/);
    assert.match(html, /تم إلغاء القشاط/);
}

// Phase 3.1 — explicit override equals default name still counts as selection
{
    const html = pieceEditHtml([
        ["edge_long_left_type_override", "", "قشاط 2 سم عادي"],
    ]);
    assert.match(html, /من قشاط افتراضي إلى قشاط 2 سم عادي/);
    assert.doesNotMatch(html, /لا تغيير/);
}

// Phase 3.1 — clear override back to default
{
    const html = pieceEditHtml([
        ["edge_long_left_type_override", "قشاط 2 سم عادي", ""],
    ]);
    assert.match(html, /من قشاط محدد قشاط 2 سم عادي إلى قشاط افتراضي/);
}

// Phase 3.1 — change override type
{
    const html = pieceEditHtml([
        ["edge_width_bottom_type_override", "Type A", "Type B"],
    ]);
    assert.match(html, /الجهة السفلية/);
    assert.match(html, /من Type A إلى Type B/);
}

// Phase 3.1 — order default edge type
{
    const msg = api.buildDefaultEdgeTypeMessage(
        versionDoc({
            changed: [["default_edge_type", "قشاط 2 سم عادي", "قشاط 2 سم مقاوم للرطوبة"]],
        }),
        frmWithPieces([]),
        { changed: [["default_edge_type", "قشاط 2 سم عادي", "قشاط 2 سم مقاوم للرطوبة"]] }
    );
    assert.match(msg.html, /تم تغيير القشاط الافتراضي للطلب/);
    assert.match(msg.html, /من قشاط 2 سم عادي إلى قشاط 2 سم مقاوم للرطوبة/);
    assert.equal(JSON.stringify(msg.claimed), JSON.stringify(["default_edge_type"]));
}

// Phase 3.1 — add Double Edge with sides
{
    const html = pieceEditHtml([
        ["extra_double", 0, 1],
        ["extra_double_reference_sides", "", '["edge_long_right","edge_width_top"]'],
    ]);
    assert.match(html, /تمت إضافة دبل ضلع لـ الدرفة رقم 5/);
    assert.match(html, /الجهة اليمنى/);
    assert.match(html, /الجهة العلوية/);
}

// Phase 3.1 — change Double Edge sides (legacy empty = all available)
{
    const html = pieceEditHtml([
        ["extra_double_reference_sides", "", '["edge_long_right"]'],
    ]);
    assert.match(html, /تم تعديل جهات دبل ضلع/);
    assert.match(html, /جميع الجهات المتاحة/);
    assert.match(html, /الجهة اليمنى/);
}

// Phase 3.1 — remove Double Edge
{
    const html = pieceEditHtml([["extra_double", 1, 0]]);
    assert.match(html, /تمت إزالة دبل ضلع من الدرفة رقم 5/);
}

// Phase 3.1 — full door double toggle
{
    const onHtml = pieceEditHtml([["extra_full_door_double", 0, 1]]);
    assert.match(onHtml, /تمت إضافة دبل كامل الدرفة/);
    const offHtml = pieceEditHtml([["extra_full_door_double", 1, 0]]);
    assert.match(offHtml, /تمت إزالة دبل كامل الدرفة/);
}

// Phase 3.1 — add single liner via JSON
{
    const html = pieceEditHtml([
        ["extra_liner", 0, 1],
        [
            "liner_specs_json",
            "",
            JSON.stringify({
                width_cm: 10,
                face: "front",
                liners: [{ id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 }],
            }),
        ],
    ]);
    assert.match(html, /تمت إضافة لاينر لـ الدرفة رقم 5/);
    assert.match(html, /العرض/);
    assert.match(html, /10/);
    assert.match(html, /الوجه الأمامي/);
    assert.doesNotMatch(html, /liner_specs_json/);
    assert.doesNotMatch(html, /"liners"/);
}

// Phase 3.1 — add second liner path
{
    const before = JSON.stringify({
        width_cm: 10,
        face: "front",
        liners: [{ id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 }],
    });
    const after = JSON.stringify({
        width_cm: 10,
        face: "front",
        liners: [
            { id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 },
            { id: "liner_2", side: "edge_long_left", offset_cm: 2, start_cm: 0, length_cm: 80 },
        ],
    });
    const html = pieceEditHtml([["liner_specs_json", before, after]]);
    assert.match(html, /تم تعديل اللاينر/);
    assert.match(html, /لاينر liner_2/);
    assert.match(html, /أُضيف على الجهة اليسرى/);
}

// Phase 3.1 — change liner width + face
{
    const before = JSON.stringify({
        width_cm: 10,
        face: "front",
        liners: [{ id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 }],
    });
    const after = JSON.stringify({
        width_cm: 12,
        face: "back",
        liners: [{ id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 }],
    });
    const html = pieceEditHtml([["liner_specs_json", before, after]]);
    assert.match(html, /من .*10.* إلى .*12/);
    assert.match(html, /الوجه الخلفي/);
}

// Phase 3.1 — remove one liner path
{
    const before = JSON.stringify({
        width_cm: 10,
        liners: [
            { id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 },
            { id: "liner_2", side: "edge_long_left", offset_cm: 2, start_cm: 0, length_cm: 80 },
        ],
    });
    const after = JSON.stringify({
        width_cm: 10,
        liners: [{ id: "liner_1", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 100 }],
    });
    const html = pieceEditHtml([["liner_specs_json", before, after]]);
    assert.match(html, /لاينر liner_2/);
    assert.match(html, /أُزيل من الجهة اليسرى/);
}

// Phase 3.1 — legacy liner scalars without JSON
{
    const html = pieceEditHtml([
        ["extra_liner", 0, 1],
        ["liner_width_cm", 0, 8],
        ["liner_reference_side", "", "edge_width_top"],
    ]);
    assert.match(html, /تمت إضافة لاينر/);
    assert.match(html, /8/);
}

// Phase 3.1 — invalid liner JSON stays safe/general
{
    const html = pieceEditHtml([["liner_specs_json", "{bad", "{also-bad"]]);
    assert.match(html, /تعذر تفسير تفاصيل اللاينر/);
    assert.doesNotMatch(html, /\{bad/);
}

// Phase 3.1 — back groove update
{
    const html = pieceEditHtml([
        ["extra_back_groove", 0, 1],
        ["back_groove_width_cm", 0, 10],
        ["back_groove_offset_cm", 0, 3],
        ["back_groove_reference_side", "", "edge_long_left"],
    ]);
    assert.match(html, /تمت إضافة فرزة الظهر/);
    assert.match(html, /العرض/);
    assert.match(html, /الإزاحة/);
    assert.match(html, /الجهة اليسرى/);
    assert.doesNotMatch(html, /_usd/);
}

// Phase 3.1 — recessed handle update/remove
{
    const updated = pieceEditHtml([
        ["recessed_handle_width_cm", 8, 10],
        ["recessed_handle_reference_side", "edge_long_right", "edge_long_left"],
    ]);
    assert.match(updated, /تم تعديل فرزة المقبض/);
    assert.match(updated, /من .*8.* إلى .*10/);
    const removed = pieceEditHtml([["extra_recessed_handle_cutout", 1, 0]]);
    assert.match(removed, /تمت إزالة فرزة المقبض/);
}

// Phase 3.1 — dimensions + edge banding together (one card, no duplicate fields)
{
    const html = pieceEditHtml([
        ["length_cm", 100, 110],
        ["edge_long_right", 0, 1],
        ["edge_long_right_type_override", "", "Type-X"],
    ]);
    assert.match(html, /تم تعديل بيانات الدرفة رقم 5/);
    assert.match(html, /المقاسات وبيانات الدرفة/);
    assert.match(html, /القشاط/);
    assert.equal((html.match(/edge_long_right/g) || []).length, 0);
    assert.match(html, /تم تفعيل القشاط/);
    assert.match(html, /من قشاط افتراضي إلى Type-X/);
}

// Phase 3.1 — multiple add-ons in one save
{
    const html = pieceEditHtml([
        ["extra_double", 0, 1],
        ["extra_full_door_double", 0, 1],
        ["extra_back_groove", 0, 1],
    ]);
    assert.match(html, /تم تعديل إضافات الدرفة رقم 5/);
    assert.match(html, /دبل ضلع/);
    assert.match(html, /دبل كامل الدرفة/);
    assert.match(html, /فرزة الظهر/);
}

// Phase 3.1 — added piece with edges/addons summarized once
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            added: [
                [
                    "pieces",
                    {
                        name: "row-new",
                        piece_no: 8,
                        width_cm: 40,
                        length_cm: 80,
                        qty: 1,
                        edge_long_right: 1,
                        edge_long_right_type_override: "",
                        extra_double: 1,
                        extra_double_reference_sides: '["edge_long_right"]',
                        extra_liner: 1,
                        liner_width_cm: 10,
                        liner_reference_side: "edge_long_left",
                    },
                ],
            ],
        }),
        frmWithPieces([])
    )[0];
    assert.match(html, /تمت إضافة الدرفة رقم 8/);
    assert.match(html, /القشاط/);
    assert.match(html, /الإضافات/);
    assert.match(html, /دبل ضلع/);
    assert.match(html, /لاينر/);
    assert.equal((html.match(/تمت إضافة دبل ضلع/g) || []).length, 0);
}

// Phase 3.1 — removed piece with addons does not invent follow-up events
{
    const html = api.buildPieceContentsForVersion(
        versionDoc({
            removed: [
                [
                    "pieces",
                    {
                        name: "row-gone",
                        piece_no: 9,
                        width_cm: 30,
                        length_cm: 60,
                        qty: 1,
                        extra_liner: 1,
                    },
                ],
            ],
        }),
        frmWithPieces([])
    )[0];
    assert.match(html, /تم حذف الدرفة رقم 9/);
    assert.equal((html.match(/dco-version-activity--card/g) || []).length, 1);
}

// Phase 3.1 — mixed version: piece edge + default edge + operational + financial
{
    const { api: localApi } = createSandbox({ viewCosts: true });
    const timeline = {
        frm: frmWithPieces([{ name: "row-a", piece_no: 5 }]),
        doc_info: {
            versions: [
                versionDoc({
                    changed: [
                        ["default_edge_type", "A", "B"],
                        ["total_area_m2", 1, 2],
                        ["mdf_cost_usd", 10, 11],
                        ["customer", "Old", "New"],
                    ],
                    row_changed: [["pieces", 0, "row-a", [["edge_long_right", 0, 1]]]],
                }),
            ],
        },
    };
    let sawFiltered = null;
    const original = function () {
        sawFiltered = JSON.parse(this.doc_info.versions[0].data);
        return [{ creation: "2026-01-01 10:00:00", content: "PARENT_LEFTOVER" }];
    };
    const items = localApi.augmentVersionTimeline(timeline, original.bind(timeline));
    assert.equal(sawFiltered.row_changed.length, 0);
    assert.equal(
        sawFiltered.changed.map((row) => row[0]).sort().join(","),
        "customer"
    );
    assert.equal(items.length, 5);
    assert.equal(items[0].content, "PARENT_LEFTOVER");
    assert.match(items[1].content, /تم تعديل قشاط الدرفة رقم 5/);
    assert.match(items[2].content, /تم تغيير القشاط الافتراضي للطلب/);
    assert.match(items[3].content, /تم تحديث نتائج حساب الطلب/);
    assert.match(items[4].content, /تم تحديث نتائج تكلفة الطلب/);
}

// Phase 3.1 — financial addon prices never appear
{
    const html = pieceEditHtml([
        ["extra_double", 0, 1],
        ["extra_double_total_usd", 1, 5],
        ["extra_double_unit_price_usd", 1, 2],
    ]);
    assert.match(html, /دبل ضلع/);
    assert.doesNotMatch(html, /usd/i);
    assert.doesNotMatch(html, /extra_double_total/);
    assert.doesNotMatch(html, /unit_price/);
}

// Phase 3.1 — XSS in edge type / liner side names
{
    const xssType = pieceEditHtml([
        ["edge_long_right_type_override", "", '<img src=x onerror="alert(1)">'],
    ]);
    assert.doesNotMatch(xssType, /<img src=x/);
    assert.match(xssType, /&lt;img src=x onerror=/);

    const xssLiner = pieceEditHtml([
        [
            "liner_specs_json",
            "",
            JSON.stringify({
                width_cm: 1,
                liners: [{ id: "liner_1", side: '<script>alert(1)</script>', offset_cm: 0, start_cm: 0, length_cm: 1 }],
            }),
        ],
    ]);
    assert.doesNotMatch(xssLiner, /<script>/);
}

// Phase 3.1 — hidden override fields still visible via activity allowlist
{
    const { api: localApi } = createSandbox({
        hiddenFields: ["Door Cutting Order Detail:edge_long_right_type_override"],
    });
    const html = localApi.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [
                ["pieces", 0, "row-a", [["edge_long_right_type_override", "", "Type-Z"]]],
            ],
        }),
        frmWithPieces([{ name: "row-a", piece_no: 5 }])
    )[0];
    assert.match(html, /Type-Z/);
}

// Phase 3.1 — English path (no AR map)
{
    const { api: enApi, window: enWindow } = createSandbox();
    enWindow.__ = (message, replace) => applyMessage(message, replace);
    const html = enApi.buildPieceContentsForVersion(
        versionDoc({
            row_changed: [["pieces", 0, "row-a", [["edge_long_right", 0, 1]]]],
        }),
        frmWithPieces([{ name: "row-a", piece_no: 5 }])
    )[0];
    assert.match(html, /Updated edge banding for door piece no\. 5/);
    assert.match(html, /Right side/);
    assert.match(html, /Edge banding enabled/);
}

// Phase 3.2 — plan settings card (Arabic labels, units, check, no raw Version.data)
{
    const { api } = createSandbox();
    const html = api.buildPlanSettingsActivityHtml({
        event_type: "plan_settings",
        event_id: "ver-plan-1:plan_settings",
        version_name: "ver-plan-1",
        creation: "2026-11-30 10:00:00",
        owner: "Administrator",
        plan_name: "CP-TEST-1",
        plan_revision: 2,
        source_type: "System",
        can_open_version: true,
        changes: [
            { fieldname: "kerf_mm", old_value: "4", new_value: "5" },
            { fieldname: "trim_margin_mm", old_value: "10", new_value: "5" },
            { fieldname: "deduct_edge_thickness", old_value: 1, new_value: 0 },
            { fieldname: "machine_type", old_value: "Auto", new_value: "CNC Router" },
            { fieldname: "board_rate_usd", old_value: "1", new_value: "2" },
        ],
    });
    assert.match(html, /تم تعديل إعدادات خطة القص/);
    assert.match(html, /خطة النظام/);
    assert.match(html, /سماكة الشفرة/);
    assert.match(html, /هامش القص/);
    assert.match(html, /خصم سماكة القشاط/);
    assert.match(html, /من مفعّل إلى غير مفعّل/);
    assert.match(html, /راوتر CNC/);
    assert.match(html, /dco-version-plan-settings-activity/);
    assert.match(html, /data-icon="setting"/);
    assert.match(html, /\/app\/Version\/ver-plan-1/);
    assert.doesNotMatch(html, /board_rate_usd/);
    assert.doesNotMatch(html, /kerf_mm/);
}

// Phase 3.3 — approval / cancel / supersede / auto-invalidate cards
{
    const { api } = createSandbox();
    const approved = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_approved",
        event_id: "v-a:plan_approved",
        version_name: "v-a",
        creation: "2026-11-30 10:00:00",
        owner: "Administrator",
        approved_by: "Administrator",
        plan_name: "CP-A",
        plan_revision: 3,
        source_type: "System",
        can_open_version: true,
    });
    assert.match(approved, /تم اعتماد خطة القص/);
    assert.match(approved, /خطة النظام/);
    assert.match(approved, /data-dco-actor="Administrator"/);
    assert.doesNotMatch(approved, /اعتمدها/);
    assert.match(approved, /data-icon="solid-success"/);

    const approvedDistinct = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_approved",
        event_id: "v-ad:plan_approved",
        version_name: "v-ad",
        creation: "2026-11-30 10:05:00",
        owner: "author@example.com",
        approved_by: "approver@example.com",
        plan_name: "CP-A",
        source_type: "System",
        can_open_version: true,
    });
    assert.match(approvedDistinct, /data-dco-actor="approver@example\.com"/);
    assert.match(approvedDistinct, /مؤلف الإصدار/);
    assert.match(approvedDistinct, /author@example\.com|Me|author/);

    const cancelled = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_cancelled",
        event_id: "v-c:plan_cancelled",
        version_name: "v-c",
        creation: "2026-11-30 11:00:00",
        owner: "me@example.com",
        plan_name: "CP-A",
        source_type: "Uploaded DXF",
        can_open_version: false,
    });
    assert.match(cancelled, /تم إلغاء اعتماد خطة القص/);
    assert.match(cancelled, /الخطة المرفوعة/);
    assert.match(cancelled, /data-dco-actor="me@example\.com"/);
    assert.doesNotMatch(cancelled, /ألغى الاعتماد/);
    assert.doesNotMatch(cancelled, /\/app\/Version\/v-c/);

    const superseded = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_superseded",
        event_id: "v-s:plan_superseded",
        version_name: "v-s",
        creation: "2026-11-30 12:00:00",
        owner: "Administrator",
        plan_name: "CP-OLD",
        source_type: "System",
        can_open_version: true,
    });
    assert.match(superseded, /تم استبدال الخطة المعتمدة/);
    assert.match(superseded, /لم تعد هذه الخطة هي خطة الإنتاج المعتمدة/);
    assert.match(superseded, /data-dco-actor-kind="system"/);
    assert.doesNotMatch(superseded, /data-dco-actor="/);

    const auto = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_auto_invalidated",
        event_id: "v-i:plan_auto_invalidated",
        version_name: "v-i",
        creation: "2026-11-30 13:00:00",
        owner: "Administrator",
        plan_name: "CP-A",
        source_type: "Board Editor",
        auto: true,
        can_open_version: true,
    });
    assert.match(auto, /تم إبطال اعتماد خطة القص/);
    assert.match(auto, /خطة محرر الألواح/);
    assert.match(auto, /أُبطل الاعتماد تلقائياً/);
    assert.match(auto, /data-dco-actor-kind="system"/);
    assert.doesNotMatch(auto, /ألغى الاعتماد/);

    const neutralCancel = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_cancelled",
        event_id: "v-n:plan_cancelled",
        version_name: "v-n",
        creation: "2026-11-30 14:00:00",
        owner: "me@example.com",
        plan_name: "CP-A",
        source_type: "System",
        neutral: true,
        can_open_version: true,
    });
    assert.match(neutralCancel, /انتهى اعتماد خطة القص/);
    assert.doesNotMatch(neutralCancel, /تم إلغاء اعتماد خطة القص/);
    assert.doesNotMatch(neutralCancel, /ألغى الاعتماد/);
    assert.match(neutralCancel, /data-dco-actor-kind="system"/);
}

// Phase 3.4 — production / operations activity cards + merge/dedupe
{
    const { api } = createSandbox();
    const dispatched = api.buildOperationsActivityHtml({
        event_id: "pse:1",
        event_type: "order_dispatched",
        creation: "2026-11-30 09:00:00",
        owner: "Administrator",
        department_label: "القص",
        stage_type: "Cutting",
        details: { path: "Cutting→Edge", assignee: "worker@example.com" },
    });
    assert.match(dispatched, /تم إرسال الطلب إلى الإنتاج/);
    assert.match(dispatched, /مسار الإنتاج/);
    assert.match(dispatched, /أول مرحلة/);
    assert.match(dispatched, /القص/);
    assert.match(dispatched, /dco-version-operations-activity/);
    assert.match(dispatched, /data-icon="shipping"/);

    const started = api.buildOperationsActivityHtml({
        event_id: "pse:2",
        event_type: "stage_started",
        creation: "2026-11-30 09:05:00",
        owner: "worker@example.com",
        department_label: '<img src=x onerror=alert(1)>',
        details: { assigned_to: "worker@example.com" },
    });
    assert.match(started, /بدأ العمل على مرحلة/);
    assert.doesNotMatch(started, /<img src=x/);
    assert.match(started, /&lt;img src=x onerror=alert\(1\)&gt;/);

    const handed = api.buildOperationsActivityHtml({
        event_id: "pse:3",
        event_type: "stage_handed_off",
        creation: "2026-11-30 09:10:00",
        owner: "Administrator",
        department_label: "تقشيط",
        details: { assignee: "next@example.com" },
    });
    assert.match(handed, /تم تسليم العمل إلى المرحلة التالية/);
    assert.match(handed, /العامل المستلم/);

    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-OPS-1" },
        is_new() {
            return false;
        },
        _dcoOperationsActivityCache: {
            orderName: "DCO-OPS-1",
            events: [
                {
                    event_id: "pse:dup",
                    event_type: "order_dispatched",
                    creation: "2026-11-30 09:00:00",
                    owner: "Administrator",
                    department_label: "القص",
                    details: { path: "P" },
                },
                {
                    event_id: "pse:dup",
                    event_type: "order_dispatched",
                    creation: "2026-11-30 09:00:00",
                    owner: "Administrator",
                    department_label: "القص",
                    details: { path: "P" },
                },
                {
                    event_id: "pse:start",
                    event_type: "stage_started",
                    creation: "2026-11-30 09:05:00",
                    owner: "Administrator",
                    department_label: "القص",
                    details: {},
                },
            ],
            fetchedAt: Date.now(),
        },
    };
    const opsItems = api.buildOperationsTimelineItems(frm);
    assert.equal(opsItems.length, 2);

    const timeline = {
        frm,
        doc_info: { versions: [] },
        get_version_timeline_contents() {
            return [{ creation: "2026-11-30 08:00:00", content: "base" }];
        },
    };
    const merged = api.augmentVersionTimeline(
        timeline,
        timeline.get_version_timeline_contents.bind(timeline)
    );
    assert.ok(merged.some((item) => item.content === "base"));
    assert.equal(
        merged.filter((item) =>
            String(item.content || "").includes("تم إرسال الطلب إلى الإنتاج")
        ).length,
        1
    );
    assert.equal(
        merged.filter((item) =>
            String(item.content || "").includes("بدأ العمل على مرحلة")
        ).length,
        1
    );
}

// Phase 3.4 — stale ops response ignored when order changes
{
    let calls = 0;
    let pending = null;
    const { api } = createSandbox({
        onCall(opts) {
            if (String(opts.method || "").includes("order_operations_activity")) {
                calls += 1;
                pending = opts;
            }
        },
    });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-OPS-OLD" },
        is_new() {
            return false;
        },
        timeline: {
            refresh() {},
        },
    };
    api.ensureOperationsActivity(frm, { force: true });
    assert.equal(calls, 1);
    assert.ok(pending);
    frm.doc = { name: "DCO-OPS-NEW" };
    pending.callback({
        message: {
            order_name: "DCO-OPS-OLD",
            events: [
                {
                    event_id: "pse:old",
                    event_type: "order_dispatched",
                    creation: "2026-11-30 09:00:00",
                    owner: "Administrator",
                    department_label: "القص",
                    details: {},
                },
            ],
        },
    });
    assert.ok(!frm._dcoOperationsActivityCache);
}

// Phase 3.2 — no Version link when unauthorized
{
    const { api } = createSandbox();
    const html = api.buildPlanSettingsActivityHtml({
        version_name: "ver-hidden",
        creation: "2026-11-30 10:00:00",
        owner: "Administrator",
        plan_name: "CP-TEST-2",
        source_type: "Uploaded DXF",
        can_open_version: false,
        changes: [{ fieldname: "kerf_mm", old_value: "4", new_value: "5" }],
    });
    assert.match(html, /الخطة المرفوعة/);
    assert.doesNotMatch(html, /\/app\/Version\/ver-hidden/);
}

// Phase 3.2 — XSS escaped in plan settings values
{
    const { api } = createSandbox();
    const html = api.buildPlanSettingsActivityHtml({
        version_name: "ver-xss",
        creation: "2026-11-30 10:00:00",
        owner: "Administrator",
        plan_name: '<img src=x onerror=alert(1)>',
        source_type: "System",
        can_open_version: true,
        changes: [
            {
                fieldname: "optimization_mode",
                old_value: "auto",
                new_value: '<script>alert(1)</script>',
            },
        ],
    });
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
}

// Phase 3.2 — merge into timeline by creation + dedupe by version name
{
    const { api } = createSandbox();
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-1" },
        is_new() {
            return false;
        },
        _dcoPlanSettingsActivityCache: {
            orderName: "DCO-1",
            events: [
                {
                    event_id: "v1:plan_settings",
                    event_type: "plan_settings",
                    version_name: "v1",
                    creation: "2026-11-30 12:00:00",
                    owner: "Administrator",
                    plan_name: "CP-1",
                    source_type: "System",
                    can_open_version: true,
                    changes: [{ fieldname: "kerf_mm", old_value: "4", new_value: "5" }],
                },
                {
                    event_id: "v1:plan_settings",
                    event_type: "plan_settings",
                    version_name: "v1",
                    creation: "2026-11-30 12:00:00",
                    owner: "Administrator",
                    plan_name: "CP-1",
                    source_type: "System",
                    can_open_version: true,
                    changes: [{ fieldname: "kerf_mm", old_value: "4", new_value: "5" }],
                },
                {
                    event_id: "v0:plan_approved",
                    event_type: "plan_approved",
                    version_name: "v0",
                    creation: "2026-11-30 11:00:00",
                    owner: "Administrator",
                    approved_by: "Administrator",
                    plan_name: "CP-1",
                    source_type: "System",
                    can_open_version: true,
                    changes: [],
                },
            ],
            fetchedAt: Date.now(),
        },
    };
    const items = api.buildPlanSettingsTimelineItems(frm);
    assert.equal(items.length, 2);
    assert.match(items[1].content, /تم اعتماد خطة القص/);
    assert.equal(items[0].creation, "2026-11-30 12:00:00");
    assert.equal(items[1].creation, "2026-11-30 11:00:00");

    const timeline = {
        frm,
        doc_info: { versions: [] },
        get_version_timeline_contents() {
            return [{ creation: "2026-11-30 10:00:00", content: "base" }];
        },
    };
    const merged = api.augmentVersionTimeline(
        timeline,
        timeline.get_version_timeline_contents.bind(timeline)
    );
    assert.equal(merged.length, 3);
    assert.ok(merged.some((item) => item.content === "base"));
    assert.equal(
        merged.filter((item) => String(item.content || "").includes("تم تعديل إعدادات خطة القص"))
            .length,
        1
    );
    assert.equal(
        merged.filter((item) => String(item.content || "").includes("تم اعتماد خطة القص"))
            .length,
        1
    );
}

// Phase 3.2 — stale async response ignored when order changes
{
    let calls = 0;
    let pending = null;
    const { api } = createSandbox({
        onCall(opts) {
            calls += 1;
            pending = opts;
        },
    });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-OLD" },
        is_new() {
            return false;
        },
        timeline: {
            refresh() {},
        },
    };
    api.ensurePlanSettingsActivity(frm, { force: true });
    assert.equal(calls, 1);
    assert.ok(pending);
    // Navigate to another order before the response arrives.
    frm.doc = { name: "DCO-NEW" };
    pending.callback({
        message: {
            order_name: "DCO-OLD",
            events: [
                {
                    version_name: "ver-old",
                    creation: "2026-11-30 09:00:00",
                    owner: "Administrator",
                    plan_name: "CP-X",
                    source_type: "System",
                    can_open_version: true,
                    changes: [{ fieldname: "kerf_mm", old_value: "1", new_value: "2" }],
                },
            ],
        },
    });
    assert.ok(!frm._dcoPlanSettingsActivityCache);
}

// Phase 4.1 — category matching + multi-category piece events + merge/load-more helpers
{
    const { api } = createSandbox();
    assert.equal(api.itemMatchesActivityCategory({ dco_event_categories: ["pieces"] }, "pieces"), true);
    assert.equal(
        api.itemMatchesActivityCategory({ dco_event_categories: ["pieces", "edge_addons"] }, "edge_addons"),
        true
    );
    assert.equal(
        api.itemMatchesActivityCategory({ dco_event_categories: ["pieces"] }, "production"),
        false
    );
    assert.equal(
        api.itemMatchesActivityCategory({ doctype: "Comment" }, "comments"),
        true
    );
    assert.equal(
        api.itemMatchesActivityCategory({ name: "load-more" }, "comments"),
        true
    );
    assert.equal(
        api.itemMatchesActivityCategory({ content: "created this" }, "pieces"),
        false
    );
    assert.equal(
        api.itemMatchesActivityCategory({ content: "created this" }, "all"),
        true
    );

    const merged = api.mergeActivityEvents(
        [
            { event_id: "pse:1", creation: "2026-11-30 10:00:00" },
            { event_id: "pse:2", creation: "2026-11-30 09:00:00" },
        ],
        [
            { event_id: "pse:2", creation: "2026-11-30 09:00:00" },
            { event_id: "pse:3", creation: "2026-11-30 08:00:00" },
        ]
    );
    assert.equal(merged.length, 3);
    assert.equal(merged[0].event_id, "pse:1");
    assert.equal(merged[2].event_id, "pse:3");

    const opsHtml = api.buildOperationsActivityHtml({
        event_id: "pse:x",
        event_type: "stage_paused",
        creation: "2026-11-30 09:00:00",
        owner: "Administrator",
        department_label: "القص",
        details: {},
    });
    assert.match(opsHtml, /data-dco-event-category="production"/);
    assert.match(opsHtml, /data-dco-event-id="pse:x"/);
    assert.match(opsHtml, /تم إيقاف مرحلة/);

    const planHtml = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_cancelled",
        event_id: "v-n:plan_cancelled",
        version_name: "v-n",
        creation: "2026-11-30 14:00:00",
        owner: "me@example.com",
        plan_name: "CP-A",
        source_type: "System",
        neutral: true,
        can_open_version: true,
    });
    assert.match(planHtml, /data-dco-event-category="plans"/);
    assert.match(planHtml, /انتهى اعتماد خطة القص/);
}

// Phase 4.1 — load-more append uses before_event_id and keeps prior events
{
    let pending = null;
    const { api } = createSandbox({
        onCall(opts) {
            if (String(opts.method || "").includes("order_operations_activity")) {
                pending = opts;
            }
        },
    });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-PAGE" },
        is_new() {
            return false;
        },
        timeline: {
            refresh() {},
            timeline_wrapper: {
                find() {
                    return { length: 0, first() { return this; }, after() { return this; }, on() { return this; }, remove() { return this; }, replaceWith() { return this; } };
                },
                prepend() {},
                append() {},
            },
        },
        _dcoOperationsActivityCache: {
            orderName: "DCO-PAGE",
            events: [
                {
                    event_id: "pse:new",
                    event_type: "order_dispatched",
                    creation: "2026-11-30 12:00:00",
                    department_label: "القص",
                    details: {},
                },
            ],
            has_more: true,
            next_before: "2026-11-30 12:00:00",
            next_before_event_id: "pse:new",
            extended: false,
            fetchedAt: Date.now(),
        },
    };
    api.setActiveActivityCategory(frm, "production");
    api.ensureOperationsActivity(frm, { append: true, force: true });
    assert.ok(pending);
    assert.equal(pending.args.before, "2026-11-30 12:00:00");
    assert.equal(pending.args.before_event_id, "pse:new");
    pending.callback({
        message: {
            events: [
                {
                    event_id: "pse:old",
                    event_type: "stage_started",
                    creation: "2026-11-30 11:00:00",
                    department_label: "القص",
                    details: {},
                },
            ],
            has_more: false,
            next_before: null,
            next_before_event_id: null,
        },
    });
    assert.equal(frm._dcoOperationsActivityCache.events.length, 2);
    assert.equal(frm._dcoOperationsActivityCache.has_more, false);
    assert.equal(api.activityHasMore(frm), false);
}

// Phase 4.1.1 — historical DCO Version load-more uses exclude_names + category
{
    let pending = null;
    const { api } = createSandbox({
        onCall(opts) {
            if (String(opts.method || "").includes("order_version_activity")) {
                pending = opts;
            }
        },
    });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-HIST" },
        is_new() {
            return false;
        },
        timeline: {
            doc_info: {
                versions: [
                    { name: "v-new-1", creation: "2026-11-30 12:00:00", data: "{}" },
                    { name: "v-new-2", creation: "2026-11-30 11:00:00", data: "{}" },
                ],
            },
            refresh() {},
            timeline_wrapper: {
                find() {
                    return {
                        length: 0,
                        first() {
                            return this;
                        },
                        after() {
                            return this;
                        },
                        on() {
                            return this;
                        },
                        remove() {
                            return this;
                        },
                        replaceWith() {
                            return this;
                        },
                    };
                },
                prepend() {},
                append() {},
            },
        },
    };
    api.setActiveActivityCategory(frm, "pieces");
    assert.equal(api.activityHasMore(frm), true);
    api.ensureOrderVersionActivity(frm, { force: true, probe: true });
    assert.ok(pending);
    assert.equal(pending.args.category, "all");
    const excluded = JSON.parse(pending.args.exclude_names);
    assert.ok(excluded.includes("v-new-1"));
    assert.ok(excluded.includes("v-new-2"));
    pending.callback({
        message: {
            events: [
                {
                    event_id: "dco-version:v-old",
                    version_name: "v-old",
                    creation: "2026-11-30 10:00:00",
                    owner: "Administrator",
                    can_open_version: true,
                    event_categories: ["pieces"],
                    data: {
                        changed: [],
                        row_changed: [
                            ["pieces", 0, "r1", [["length_cm", "100", "120"]]],
                        ],
                        added: [],
                        removed: [],
                    },
                },
            ],
            has_more: true,
            next_before: "2026-11-30 10:00:00",
            next_before_event_id: "dco-version:v-old",
        },
    });
    assert.equal(frm._dcoOrderVersionActivityCache.events.length, 1);
    assert.equal(frm._dcoOrderVersionActivityCache.has_more, true);
    assert.equal(frm._dcoOrderVersionActivityCache.allStreamProbed, true);
    const items = api.buildOrderVersionTimelineItems(frm);
    assert.ok(items.length >= 1);
    assert.match(String(items[0].content), /dco-version-piece-activity/);
    assert.equal(JSON.stringify(items[0].dco_event_categories), JSON.stringify(["pieces"]));
}

// Phase 4.2 — exclude_names stays on Frappe window only; collapse long details; XSS escape
{
    const { api } = createSandbox();
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-SEEK" },
        is_new() {
            return false;
        },
        timeline: {
            doc_info: {
                versions: Array.from({ length: 10 }, (_, index) => ({
                    name: `v-win-${index}`,
                    creation: `2026-11-30 12:${String(index).padStart(2, "0")}:00`,
                    data: "{}",
                })),
            },
            refresh() {},
        },
        _dcoOrderVersionActivityCache: {
            orderName: "DCO-SEEK",
            events: Array.from({ length: 40 }, (_, index) => ({
                event_id: `dco-version:hist-${index}`,
                version_name: `hist-${index}`,
                creation: `2026-11-29 10:${String(index % 60).padStart(2, "0")}:00`,
                event_categories: ["calc_cost"],
                data: { changed: [], row_changed: [], added: [], removed: [] },
            })),
            has_more: true,
            next_before: "2026-11-29 10:00:00",
            next_before_event_id: "dco-version:hist-39",
            allStreamProbed: true,
            extended: true,
            fetchedAt: Date.now(),
        },
    };
    const windowNames = api.frappeWindowVersionNames(frm);
    assert.equal(windowNames.length, 10);
    assert.ok(!windowNames.includes("hist-0"));
    assert.equal(api.knownOrderVersionNames(frm).length >= 50, true);

    const blocks = ["<div>a</div>", "<div>b</div>", "<div>c</div>", "<div>d</div>"];
    const collapsed = api.collapseDetailBlocks(blocks);
    assert.match(collapsed, /data-dco-expand-details/);
    assert.match(collapsed, /dco-version-activity__extra/);
    assert.equal(api.collapseDetailBlocks(blocks.slice(0, 2)).includes("data-dco-expand-details"), false);

    assert.equal(api.escapeHtml(`<img src=x onerror=alert(1)>`), "&lt;img src=x onerror=alert(1)&gt;");
    assert.equal(api.categoryHasLoadedMatch(frm, "edge_addons"), false);
    assert.equal(api.categoryHasLoadedMatch(frm, "calc_cost"), true);
}

// Scroll stability + empty category message (height reserve, no premature empty)
{
    const { api, window: sandboxWindow } = createSandbox();
    const doc = createMiniDocument();
    doc.body = doc.createElement("body");
    doc.documentElement = doc.createElement("html");
    doc.scrollingElement = null;
    doc.querySelector = () => null;
    doc.defaultView = sandboxWindow;

    const scrollRoot = doc.createElement("div");
    scrollRoot.style = {};
    scrollRoot.isConnected = true;
    scrollRoot.scrollTop = 900;
    Object.defineProperty(scrollRoot, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(scrollRoot, "scrollHeight", { value: 2000, configurable: true });

    const items = doc.createElement("div");
    items.className = "timeline-items";
    items.style = {};
    items.parentElement = scrollRoot;
    Object.defineProperty(items, "offsetHeight", {
        configurable: true,
        get() {
            return Array.prototype.reduce.call(
                items.children,
                (sum, child) => sum + Number(child.offsetHeight || 0),
                0
            );
        },
    });

    const tall = doc.createElement("div");
    Object.defineProperty(tall, "offsetHeight", { value: 1200, configurable: true });
    items.appendChild(tall);
    scrollRoot.appendChild(items);
    scrollRoot.parentElement = doc.body;
    doc.body.parentElement = null;
    doc.body.appendChild(scrollRoot);

    sandboxWindow.getComputedStyle = (el) => ({
        overflowY: el === scrollRoot ? "auto" : "visible",
        paddingTop: "0",
        paddingBottom: "0",
    });

    assert.equal(api.findActivityScrollParent(items), scrollRoot);

    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-SCROLL" },
        timeline: {
            timeline_items: [],
            timeline_items_wrapper: {
                get() {
                    return items;
                },
            },
            timeline_wrapper: {
                get() {
                    return scrollRoot;
                },
            },
        },
    };
    api.setActiveActivityCategory(frm, "production");
    api.captureActivityScroll(frm);
    assert.equal(api.getTimelineItemsElement(frm), items);
    const reserved = api.reserveTimelineItemsHeight(frm);
    assert.equal(reserved >= 1200, true);
    assert.equal(items.style.minHeight, `${reserved}px`);

    // Still exploring history → no final empty message while seeking/has_more.
    frm._dcoActivityFilterState.seeking = true;
    assert.equal(api.shouldShowCategoryEmptyMessage(frm), false);
    frm._dcoActivityFilterState.seeking = false;
    frm._dcoActivityFilterState.seekHasMore = false;
    frm._dcoOperationsActivityCache = {
        orderName: "DCO-SCROLL",
        events: [],
        has_more: false,
        allStreamProbed: true,
    };
    assert.equal(api.shouldShowCategoryEmptyMessage(frm), true);

    // Shrinking content must keep reserved min-height (root cause of jump).
    items.removeChild(tall);
    const short = doc.createElement("div");
    Object.defineProperty(short, "offsetHeight", { value: 40, configurable: true });
    items.appendChild(short);
    api.fitReservedTimelineHeight(frm);
    assert.equal(items.style.minHeight, `${reserved}px`);

    api.restoreActivityScroll(frm);
    assert.equal(scrollRoot.scrollTop, 900);

    api.setActiveActivityCategory(frm, "all");
    // Tall content again releases the reserve.
    items.removeChild(short);
    const again = doc.createElement("div");
    Object.defineProperty(again, "offsetHeight", { value: reserved + 20, configurable: true });
    items.appendChild(again);
    api.fitReservedTimelineHeight(frm);
    assert.equal(items.style.minHeight, "");
}

// Full-name display for activity actors (never show email as the visible label)
{
    const { api, window: sandboxWindow } = createSandbox();
    sandboxWindow.cur_frm = null;
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-NAMES" },
        timeline: {
            doc_info: {
                user_info: {
                    "cached@example.com": { fullname: "من الكاش" },
                },
                info_logs: [
                    {
                        owner: "ahmad@example.com",
                        content: "تم اعتماد خطة القص بواسطة ahmad@example.com من المصدر System.",
                    },
                ],
                comments: [
                    {
                        content: "Please email billing@example.com about payment.",
                    },
                ],
            },
        },
    };

    assert.equal(api.resolveUserDisplayName("ahmad@example.com", frm), "مستخدم غير معروف");
    api.rememberActivityUserLabels(frm, {
        "ahmad@example.com": "أحمد محمد",
        "jane@example.com": "Jane Doe",
        "evil@example.com": '<img src=x onerror=alert(1)>',
        "mailish@example.com": "still@an.email",
    });
    // Email-like labels from the API are ignored.
    assert.equal(api.resolveUserDisplayName("mailish@example.com", frm), "مستخدم غير معروف");
    assert.equal(api.resolveUserDisplayName("ahmad@example.com", frm), "أحمد محمد");
    assert.equal(api.resolveUserDisplayName("jane@example.com", frm), "Jane Doe");
    assert.equal(api.resolveUserDisplayName("cached@example.com", frm), "من الكاش");
    assert.equal(api.resolveUserDisplayName("shop-floor-1", frm), "shop-floor-1");
    assert.equal(
        api.resolveUserDisplayName("evil@example.com", frm),
        '<img src=x onerror=alert(1)>'
    );

    const linked = api.userLink("ahmad@example.com", frm);
    assert.match(linked, /أحمد محمد/);
    assert.doesNotMatch(linked, />ahmad@example\.com</);
    const linkedEvil = api.userLink("evil@example.com", frm);
    assert.match(linkedEvil, /&lt;img/);
    assert.doesNotMatch(linkedEvil, /<img src=x/);

    sandboxWindow.cur_frm = frm;
    const approvedWithFrm = api.buildPlanLifecycleActivityHtml({
        event_type: "plan_approved",
        event_id: "v1:plan_approved",
        version_name: "v1",
        creation: "2026-12-01 10:00:00",
        owner: "ahmad@example.com",
        approved_by: "ahmad@example.com",
        plan_name: "CP-1",
        source_type: "System",
        can_open_version: true,
    });
    assert.match(approvedWithFrm, /data-dco-actor="ahmad@example\.com"/);
    assert.doesNotMatch(approvedWithFrm, /اعتمدها/);
    // Visible full name is rendered in the shared footer beside the timestamp.
    const pieceHtml = api.buildPieceContentsForVersion(
        versionDoc(
            {
                row_changed: [["pieces", 0, "row-a", [["length_cm", 10, 11]]]],
            },
            { owner: "ahmad@example.com" }
        ),
        frm
    )[0];
    assert.match(pieceHtml, /data-dco-actor="ahmad@example\.com"/);

    const rewritten = api.rewriteSystemCommentActor(
        "تم اعتماد خطة القص بواسطة ahmad@example.com من المصدر System.",
        frm
    );
    assert.equal(rewritten, "تم اعتماد خطة القص بواسطة أحمد محمد من المصدر System.");
    assert.equal(
        api.rewriteSystemCommentActor(
            "Please email billing@example.com about payment.",
            frm
        ),
        "Please email billing@example.com about payment."
    );
    assert.equal(
        api.rewriteSystemCommentActor(
            "Order cancelled by ghost@example.com on 2026-12-01.",
            frm
        ),
        "Order cancelled by ghost@example.com on 2026-12-01."
    );
}

// Phase 4.2 — category seek uses filtered API without moving all-stream cursor
const phase42Seek = (() => {
    let pending = null;
    let notifyPending = null;
    const pendingReady = new Promise((resolve) => {
        notifyPending = resolve;
    });
    const { api } = createSandbox({
        onCall(opts) {
            if (String(opts.method || "").includes("order_version_activity")) {
                pending = opts;
                if (notifyPending) notifyPending();
            }
        },
    });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-RARE" },
        is_new() {
            return false;
        },
        timeline: {
            doc_info: { versions: [{ name: "v-top", creation: "2026-11-30 12:00:00", data: "{}" }] },
            refresh() {},
            timeline_wrapper: {
                find() {
                    return {
                        length: 0,
                        first() {
                            return this;
                        },
                        after() {
                            return this;
                        },
                        on() {
                            return this;
                        },
                        remove() {
                            return this;
                        },
                        replaceWith() {
                            return this;
                        },
                    };
                },
                prepend() {},
                append() {},
            },
        },
        _dcoOrderVersionActivityCache: {
            orderName: "DCO-RARE",
            events: [],
            has_more: true,
            next_before: "2026-11-30 11:00:00",
            next_before_event_id: "dco-version:keep-cursor",
            allStreamProbed: true,
            extended: true,
            fetchedAt: Date.now(),
        },
    };
    api.setActiveActivityCategory(frm, "edge_addons");
    const seekPromise = api.beginCategorySeek(frm, "edge_addons");
    return pendingReady
        .then(() => {
            assert.ok(pending);
            assert.equal(pending.args.category, "edge_addons");
            assert.equal(pending.args.before, undefined);
            pending.callback({
                message: {
                    events: [
                        {
                            event_id: "dco-version:edge-old",
                            version_name: "edge-old",
                            creation: "2026-11-20 08:00:00",
                            owner: "Administrator",
                            can_open_version: true,
                            event_categories: ["edge_addons"],
                            data: {
                                changed: [["default_edge_type", "A", "B"]],
                                row_changed: [],
                                added: [],
                                removed: [],
                            },
                        },
                    ],
                    has_more: false,
                    next_before: null,
                    next_before_event_id: null,
                },
            });
            return seekPromise;
        })
        .then(() => {
            assert.equal(frm._dcoOrderVersionActivityCache.next_before, "2026-11-30 11:00:00");
            assert.equal(
                frm._dcoOrderVersionActivityCache.next_before_event_id,
                "dco-version:keep-cursor"
            );
            assert.equal(frm._dcoOrderVersionActivityCache.has_more, true);
            assert.equal(frm._dcoOrderVersionActivityCache.events.length, 1);
            assert.equal(api.categoryHasLoadedMatch(frm, "edge_addons"), true);
        });
})();

phase42Seek
    .then(() => {
        console.log("dco_version_timeline_adapter tests passed");
    })
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
