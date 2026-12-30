# 20 — تجهيز محرر الألواح للعمل دون اتصال (المرحلة الأولى)

> **Status:** Canonical for Board Editor offline prepare and first open  
> **Depends on:** [19 — DCO Local-First Form Open](19_DCO_LOCAL_FIRST_FORM_OPEN.md)

المرحلة الأولى تجهّز موارد محرر الألواح وProjection الرسمية، ثم تفتح المحرر الحالي Local-first. لا تحفظ تعديلات غير محفوظة، ولا تولّد DXF/NC محليًا، ولا ترسل حفظًا رسميًا دون اتصال.

## المسار والموارد

زر خطة القص يفتح `/app/board-editor/{order_name}/{plan_name}`، وFrappe v16 يحوّله إلى `/desk/board-editor/...`. بعد التحميل قد يعيد موجّه Desk كتابة المسار إلى `/desk/almdina-erp/board-editor/...`. عامل الخدمة يعيد توجيه `/app` دون اتصال، ويخدم مستند Desk الأصلي المخزّن لمساري `/desk/board-editor` و`/desk/almdina-erp/board-editor`، مع دعم `/source`. تعريف الصفحة يُحفظ من `frappe.desk.desk_page.getpage` للمفتاح `board-editor` حسب الموقع والمستخدم. ملفات JavaScript وCSS الخاصة بالمحرر تُجهَّز مسبقًا مع رموز `?v=` الحالية، دون Service Worker منافس.

## التخزين

بيانات المحرر تُحفظ في IndexedDB `official_board_editor_projections` داخل قاعدة الكاش الرسمية، بمعزل `Site + User + Order + Plan`. المصدر الوحيد هو `get_board_editor_projection`. لا يُعاد بناء Projection من لقطة خطة القص، ولا تُحفظ رموز CSRF أو أسرار الجلسة.

عند تخزين طلب، تُجدول الخطط التي تظهر في `plan_workspace` والمصرح بعرضها. التجهيز تسلسلي، لا يؤخر عرض الطلب، ويتوقف عند انقطاع الاتصال ثم يُستأنف. الاستدعاء قراءة فقط ولا يعيد حساب الخطة ولا ينشئ مسودة. إذا فشل تجهيز خطة لإصدار `modified` معيّن، لا يُعاد طلبها حتى يتغير ذلك الإصدار. التجهيز الخلفي يستخدم طلب قراءة صامتًا حتى لا يفتح حوار خطأ السيرفر أثناء تصفح الطلبات.

## الفتح

عند فتح مسار `board-editor` يحمّل `dco_offline_bootstrap.js` metadata الخاص بـDocType `Page` وتعريف الصفحة المخزّنين لنفس الموقع والمستخدم قبل `frappe.views.pageview.with_page`، حتى لا يبدأ طلب `getpage` المجمّد في Frappe إذا كانت النسخة المخزّنة جاهزة. بعدها يُكمل `frappe.views.pageview.show` الأصلي إذا لم تُسجَّل الصفحة بعد، ويُعاد التحقق من تعريف الصفحة في الخلفية دون تجميد الواجهة. لا يعتمد الفتح على `_page:board-editor` ولا يعيد تهيئة محرر مسجّل، ويتجاهل النتيجة إذا تغيّر المسار. إذا كانت النسخة المحلية كاملة ومتوافقة ومصرحًا بها، يُهيَّأ المحرر الحالي منها مباشرة ثم يُتحقق من السيرفر في الخلفية دون انتظار تلك الاستجابة قبل التفاعل. تطابق الإصدار لا يعيد البناء. اختلاف الإصدار يحدّث المحرر فقط إذا لم يبدأ التحرير. رفض الصلاحية من السيرفر يبطل النسخة المحلية ولا يُعامل كانقطاع. إذا انقطع اتصال المتصفح لا يُطلق تحقق خلفي متكرر. إذا لم تُجهَّز الخطة تظهر رسالة واضحة بدل محرر فارغ.

الحفظ والمراجعة ونسخ الخطة والرسم تبقى عمليات سيرفر. المرحلة التالية يمكن أن تضيف Recovery، وهذه المرحلة لا تدّعي حفظ التعديلات محليًا بصورة دائمة.

## التشخيص

```js
await almdina.dcoCache.boardEditor.diagnostics();
await almdina.dcoCache.boardEditor.inspect(orderName, planName);
await almdina.dcoCache.boardEditor.readForOpen(orderName, planName);
AlmdinaDcoOffline.diagnostics();
```
