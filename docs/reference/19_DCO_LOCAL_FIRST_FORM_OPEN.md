# 19 — فتح طلب القص من النسخة المحلية

> **Status:** Canonical for the DCO official-cache form open path  
> **Flag:** معطل افتراضيًا لكل موقع ومستخدم

عندما يكون Desk مفتوحًا وطلب القص مخزنًا وموارد النموذج جاهزة، فتح **نموذج** طلب القص يقرأ لقطة IndexedDB ثم يمرّرها إلى دورة حياة `FormFactory.render` الأصلية قبل اكتمال التحقق من السيرفر. نجاح قراءة IndexedDB أو `hydrate` لا يُسجَّل عرضًا. العرض يُسجَّل فقط بعد اكتمال `refresh` دون استثناء، وتطابق `docname` مع الطلب المطلوب، واكتمال رسم الحقول في دورة Frappe غير المتزامنة.

`FormFactory` المحلي يعيد `super.show_doc` لكل DocType غير طلب القص. `frappe.call` و`frappe.model.with_doc` وقوائم Frappe وبقية الصفحات تبقى على تنفيذها الأصلي. لا يُحمَّل `door_cutting_order_form.bundle.js` ضمن `app_include_js`. عند تفعيل الفتح المحلي يُنفَّذ الـbundle في الخلفية بعد جاهزية Desk عبر `AlmdinaDcoFormAssetBootstrap.load({ announce: false })`. رابط `preload` ليس تنفيذًا. `frappe.require` يَحلّ أيضًا عند فشل الشبكة، لذلك الجاهزية هي `AlmdinaDcoFormBundle.ready` فقط.

قبل `refresh(name)` تُكمَل `grid_pagination` إذا كان النموذج مهيأً والجداول لم تُرسم بعد. `FrappeForm.switch_doc` يستدعي `grid_pagination.go_to_page` قبل تعيين `docname`. استدعاء `refresh` في هذه الحالة يرمي ويستبقي ترويسة الطلب السابق. إذا تعذر تجهيز الموارد أو فشل العرض، تُخفى حقول النموذج السابق وتظهر حالة فشل مع إعادة محاولة، ولا تُمنح الكتابة.

موارد التبويبات تُطلب صراحة عبر `almdina.dcoCache.formOpen.readResource` من شاشات الملاحظات ودورة الطلب وخطة القص ومرحلة التنفيذ والملفات التشغيلية والتكلفة. التخزين المسبق والمزامنة يستمران خارج النموذج. السيرفر يبقى مرجع الصلاحيات والحفظ والاعتماد. لا يوجد Service Worker، ولا يُفترض أن يعمل Desk بعد إغلاق المتصفح دون اتصال.

اللقطة ليست نسخة حرفية من `getdoc`. هي ظرف يفصل:

- مستند الطلب بعد صلاحيات الحقول، من دون ملفات DXF/NC أو أسرار الجلسة.
- سياق النموذج: `docinfo` وعناوين الروابط.
- موارد العرض التابعة: الملاحظات، دورة الطلب، خطة القص، مرحلة التنفيذ، قائمة الملفات التشغيلية، والتكلفة لمن يملك عرضها.
- مسودات Recovery تبقى في مخزنها الخاص ولا تُعامل كلقطة رسمية.

النسخة غير المتحقق منها تُعرض للقراءة. بعد تطابق الإصدار والبصمة تُستعاد صلاحيات السيرفر. اختلاف الإصدار يبقي النسخة المحلية ظاهرة حتى تصل اللقطة الجديدة. سحب القراءة يحذف النسخة المحلية. انقطاع الشبكة ليس سحب صلاحية.

التفعيل من Console بعد فتح Desk:

```js
await almdina.dcoCache.configure({ enabled: true });
await almdina.dcoCache.formOpen.configure({ enabled: true });
await almdina.dcoCache.formOpen.prepareResources();
await almdina.dcoCache.formOpen.diagnostics();
```

`diagnostics().open` يذكر الطلب المطلوب والطلب المعروض فعليًا، وآخر مرحلة (`open_requested` حتى `local_form_visible` ثم `server_validation_started` / `server_validation_completed`)، وجاهزية metadata والـbundle، وسبب الفشل، وهل عرض النموذج انتظر الشبكة. لا يتضمن حقول الطلب أو التكاليف. `last_reason: "disabled"` لا يبقى بعد التفعيل.

عند تفعيل Local-First يبدأ `formOpen.prepareResources()` تجهيز حزم العرض الخاصة بخطة القص والتكلفة والملفات التشغيلية في الخلفية بعد جاهزية Desk. هذا التجهيز لا يحجب فتح النموذج الأساسي أو قائمة الطلبات، ولا يُنفَّذ عند تعطيل الميزة. سجل كل حزمة يميز `idle` و`loading` و`ready` و`failed`، ويوحد الطلبات المتزامنة، ويحرر المحاولة الفاشلة لإعادة المحاولة المحدودة عند عودة الاتصال أو من زر التبويب. نجاح `frappe.require` أو preload وحده لا يسجل الجاهزية؛ يلزم تحقق globals الخاصة بواجهة العرض.

`diagnostics()` يعرض `workspace_assets` لكل حزمة مع المرحلة، عدد المحاولات، وقت آخر محاولة، آخر فشل، وحالة التحميل. كما يوضح `open.dirty_document_reason` السبب المحدد لتجاوز الفتح المحلي (`recovery_restore_in_progress` أو `unsaved_document` أو `frappe_dirty`). علامة `__almdina_edit_session_abandoned` وحدها أثر دورة حياة Form cached ولا تُعامل كتعديل غير محفوظ عندما يثبت Frappe أن المستند نظيف.

إذا حلّ `frappe.require` دون أن تكتمل globals المطلوبة، يحرر Registry مجموعة DCO deduplication الخاصة بها عبر واجهة Frontend Foundation الداخلية، ثم يعيد المحاولة دون إزالة الموارد التي نجحت فعليًا. مطابقة موارد الفشل مع `frappe.assets._executed` تتجاهل الفرق بين المسار النسبي/المطلق وversion query. عند نجاح المجموعة، يعاد تفعيل التبويب الذي ما زال مفتوحًا بدل الاكتفاء بإزالة رسالة الخطأ.
