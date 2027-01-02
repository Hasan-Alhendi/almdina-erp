# 09 — التشغيل والإصدارات

> **Status:** Canonical release policy  
> **Audience:** DevOps, maintainers, release owners

هذه الوثيقة تصف **Contract الإصدار** ولا تحتوي Secrets أو تفاصيل خادم خاصة ببيئة واحدة.

## 1. الفروع

- `Develop`: Integration branch للتطوير المختبر.
- Feature branches: العمل الجاري وPRs.
- `main`: Release/promotion branch فقط، ولا يُعدّل لمجرد انتهاء Feature ما لم يصدر قرار Release صريح.

## 2. رحلة التغيير إلى الإنتاج

```mermaid
flowchart LR
    A[Feature branch] --> B[PR to Develop]
    B --> C[CI gates]
    C --> D[Merge to Develop]
    D --> E[Deploy test/staging target]
    E --> F[Smoke/UAT as needed]
    F --> G{Release approved?}
    G -- yes --> H[Promote/release main]
    G -- no --> I[Keep Develop as integration]
```

## 3. قبل Deployment

- حدد exact Git SHA، لا “latest” فقط.
- راجع PR/Diff.
- تحقق من CI على نفس SHA.
- اعرف هل هناك schema/patch/migration.
- خذ Backup مناسب قبل Migration عالية الأثر.
- تأكد أن rollback path معروف.

### شرط إصدار خاص بخطط القص وDXF

عند وجود خطط System أو Uploaded DXF قديمة، طبّق [Cutting Plan release safety](CUTTING_PLAN_RELEASE_SAFETY.md) **قبل النشر**: نسخة احتياطية كاملة (DB + public/private files + site config) مجرّبة الاستعادة، إثبات SHA/image المنشور فعلًا، نجاح اختبارات العقود V1–V4 وLifecycle في CI، ثم Preflight على نسخة معزولة من بيانات الموقع. لا تتجاوز فشلًا غير مفسر بإعادة رفع DXF جماعيًا أو تصفير Stale Flags. اختبارات CI وحدها لا تحل محل مقارنة بيانات المعمل؛ ويجب التحقق من إعداد Required Status Checks في GitHub.

## 4. Frappe migration contract

الأوامر الدقيقة قد تختلف حسب Docker/Bench wrapper للبيئة، لكن التسلسل المنطقي:

```text
fetch/build exact app revision
install app only for new site
bench --site <site> migrate
build/refresh assets when frontend assets changed
clear/reload caches when required
restart relevant workers/services
ensure the Frappe `long` queue worker is running; Save-triggered and manual System plan recalculation are enqueued there and will stay queued if no worker is available. A queued job is not treated as failed merely because it is waiting. If a running worker dies, heartbeat expiry plus the RQ failure callback and the minute scheduler mark the job failed and publish Realtime without browser polling.
ensure scheduler is enabled and a `long` queue worker is running for scheduled/manual backup and restore preparation jobs
smoke test
```

لا تنسخ أوامر `SETUP_v1.0.md` القديمة بشكل أعمى إذا تعارضت مع البيئة الحالية.

## 5. Migration rules

- Patch يجب أن يكون idempotent.
- اختبر `migrate` مرتين في CI.
- لا تعيد حساب historical approved snapshots بلا قرار migration صريح.
- إذا تغير معنى Field وليس شكله فقط، اكتب خطة data transition.
- بعد destructive migration، code rollback وحده قد لا يكفي؛ خطط للبيانات أيضًا.

## 6. Assets/UI

عند تعديل JS/CSS/workspace assets:

- تأكد أن build pipeline للبيئة أخذ commit الجديد.
- لا تشخص stale browser asset كـBusiness bug قبل فحص cache/build.
- لكن لا تستخدم cache كتبرير لبيانات DCO خاطئة بعد navigation؛ افصل asset-cache عن client state bug.

### إصدار تطبيق سكانر Windows

- ابنِ `AlmdinaScannerBridgeSetup.exe` من Workflow `Windows Scanner Bridge` على SHA المرشح نفسه.
- Artifact غير الموقّع مخصص لـUAT فقط؛ إصدار الموظفين يجب أن يمر بتوقيع Authenticode وtimestamp، ويمنع الـWorkflow نشر Release بلا توقيع.
- انشر tag بالشكل `scanner-bridge-v*` ليصبح المثبت الموقّع في رابط GitHub Release الثابت الذي تعرضه الواجهة.
- اختبر التثبيت per-user، التشغيل مع تسجيل الدخول، `/health`، WIA، الإلغاء، والإزالة على جهاز Windows فعلي.
- التطبيق لا يحتاج migration أو صلاحية مدير، ولا يجوز استبدال loopback بعنوان شبكي.

## 7. Smoke checklist

بعد deployment مهم، اختبر بحسابات غير Administrator أيضًا:

- Login/Desk/workspace.
- فتح DCO صحيح بالاسم وعدم ظهور بيانات طلب سابق.
- إنشاء/تعديل طلب حسب persona.
- Cutting Plan tab.
- Cost visibility للشخص المالي وعدم ظهورها للعامل.
- Shop Floor inbox للـassignee الصحيح.
- Start/Handoff إن كان release يمس الإنتاج.
- DXF/print إذا كانت الملفات تغيرت.
- Permission page إذا مس التغيير الصلاحيات.

## 8. Rollback

الـRollback المهني يحدد مسبقًا:

- previous known-good app SHA/image.
- DB backup point.
- هل migration backward-compatible؟
- هل ملفات/attachments تغيرت؟
- ما smoke tests بعد rollback؟

لا تعد بـRollback لحظي إذا كان migration غير قابل للعكس.

## 9. Logs وتشخيص المشاكل

عند incident اجمع:

- exact SHA/image.
- user/persona.
- DCO/stage identifiers.
- request/endpoint إن أمكن.
- browser/server error.
- whether refresh changes result.
- relevant worker/web logs, including the Frappe `long` queue if Cutting Plan save-recalculation did not start.

تجنب تعديل عدة طبقات “للتجربة” قبل تحديد أول boundary يظهر فيها السلوك الخاطئ.

## 10. أسرار وإعدادات بيئية

- لا تضع passwords/tokens في repository docs.
- Server-specific paths/scripts يمكن توثيقها في Runbook خاص بالبيئة إذا لزم، لكن لا تجعل Architecture المرجعية تعتمد على اسم خادم واحد.
- Secrets تبقى في environment/secret management المعتمد.
- Backup & Restore يعيد استخدام Frappe v16 `BackupGenerator` و`bench restore`/`migrate`. اتصال External يستخدم Paramiko/SFTP؛ يجب تثبيت dependency، وإضافة host key مسبقًا إلى `known_hosts` لمستخدم bench، وضبط مسار بعيد مطلق وغير جذري. External Backup معطّل افتراضيًا وتبقى بيانات الخادم فارغة. حقول password/private key/passphrase تُحفظ كحقول Frappe `Password` ولا تُسجل أو تُعاد للمتصفح. تشغيل Restore يحتاج DB root password في إعداد Frappe المشترك/الخاص بالموقع، ومساحة تكفي Safety Backup كاملة؛ بدونه يبقى زر الاستعادة معطّلًا. بعد النشر افحص scheduler والـ`long` worker ونفّذ Test SSH Connection قبل تفعيل الجدولة الخارجية.
- تكامل WhatsApp المحلي (OpenWA) يقرأ `OPENWA_BASE_URL` و`OPENWA_API_KEY` من متغيرات البيئة أو ملف `.env` في جذر التطبيق. القالب الملتزم هو `.env.example` فقط؛ ملف `.env` نفسه لا يُرفع. المفتاح لا يُرسل إلى المتصفح ولا يُحفظ في `Almdina ERP Settings`. معرّف الجلسة واسمها يُحفظان في الحقلين المخفيين `whatsapp_session_id` و`whatsapp_session_name` داخل `Almdina ERP Settings`. كل طلب حالة أو إرسال أو QR يستخدم المعرّف المحفوظ فقط. إذا لم يكن المعرّف محفوظاً وبقي الاسم، تُستعاد الجلسة بهذا الاسم فقط ويُحفظ معرّفها، دون فتح QR عند دخول الإعدادات. إنشاء جلسة جديدة يولّد اسماً عشوائياً غير موجود في قائمة الخادم ثم يحفظ الاسم والمعرّف. إنشاء الجلسة وبدء تشغيلها ينتظران حتى 180 ثانية. التشغيل ورمز QR يكونان فقط من زر إنشاء الجلسة أو زر إعادة الاتصال. لا تُربط جلسة مشروع آخر. جلسة المصنع تُدار من صفحة إعدادات المعمل لمن يملك `manage_whatsapp_session`، والحالة الحية تأتي من OpenWA. نص القياسات (أول إرسال وتعديلات لاحقة) والفاتورة يُرفق مع ملف PDF في رسالة واحدة بحد 1024 حرفًا، ورسائل إتمام المراحل المفعّلة على المسار تبقى نصًا مستقلًا. تُضبط كلها من قسم رسائل واتساب في الإعدادات (`edit_whatsapp_messages`؛ `{order_name}` لرقم الطلب و`{stage_label}` لاسم المرحلة). ملف القياسات المرسل هو نفس مستند طباعة جدول القياسات (ليس Print Format `Door Cutting Measurements`): يُبنى HTML على الخادم ثم يُحوَّل إلى PDF عبر Chromium المضمّن في الـbench (`--print-to-pdf`) ثم يرجع إلى `frappe.utils.pdf.get_pdf` لنفس HTML إن لزم. فاتورة الزبون عبر واتساب تُبنى بنفس الآلية من مستند الطباعة الموحّد (قياسات + عرض السعر المعتمد) وتحتاج `print_customer_invoice`. يجب أن يتوفر مساحة قرص كافية لملفات PDF المؤقتة.

## 11. Release note المطلوبة

لكل Release اذكر:

- from SHA -> to SHA.
- migrations/patches.
- user-visible changes.
- permission/security changes.
- known risks.
- CI/UAT evidence.
- rollback target.

## 12. عزل الاختبار وإلزامية بوابات الدمج

- قبل تفعيل بيئة مستعادة من الإنتاج للاختبار، امنع رسائل WhatsApp والإشعارات والإجراءات الخارجية الحية وجدولة الإنتاج غير المقصودة، وتحقق من العزل بدل الاكتفاء بتغيير اسم الموقع. افحص صلاحيات ملفات المستأجر ونطاق بياناته في الاختبارات ذات الصلة.
- وجود Workflow في المستودع أو نجاحه يدويًا لا يعني أنه **Required Status Check**. مسؤول المستودع يتحقق من Rulesets/branch protection للفروع المستهدفة، بما فيها `Develop` و`main`، ومن أن الفحوص المطلوبة لا يمكن تجاوزها دون قرار إداري معلن.
- أي تقرير قبل Release يفرق بين CI الناجحة على SHA محدد، وفرض تلك البوابات عند الدمج، وUAT الفعلي، والنسخة المنشورة بالفعل. لا تخلط بين هذه الأدلة أو تدّعِ صلاحية خطة NC من DXF وحده.

### Backup ZIP transfer (same site)

The Backup History panel can stream a completed local backup as a single ZIP and import that ZIP through a private, sequential 4 MiB chunk upload. The ZIP contains the original database, public files, private files, and site config artifacts plus a versioned manifest. Upload requires `manage_backups`; download requires both `manage_backups` and `restore_backups` because the package contains the original site config. Restore requires `restore_backups`. Imported files are kept outside automatic local retention and are restored through the existing safety backup and restore runner.

The default ZIP upload limit is 4 GiB; `backup_zip_max_bytes` in site/common configuration can change it up to a hard 32 GiB ceiling. The reverse proxy must allow multipart requests of at least 4 MiB plus overhead, and the site needs free space for the uploaded ZIP, extracted artifacts, and a later safety backup. A ZIP includes the original site config and its secrets; store and transfer it as sensitive data. Imports require the exact site name, database type, installed app versions, matching encryption key, valid Frappe database dump and file archives. Frappe's own optional GPG-encrypted artifacts are currently rejected. No live database or site config is modified by importing. Restore still requires DB root configuration in the Frappe runtime.
