# المرحلة 2 — خريطة اعتماديات Boot

الأحجام أدناه من قياس Administrator باللغة العربية في [baseline.json](baseline.json).
لم تُحذف أي خاصية من هذه الخريطة.

## مسار توليد Desk

```text
GET /desk
→ frappe/www/desk.py:get_context
→ frappe/sessions.py:get
   → frappe/boot.py:get_bootinfo
      → load_desktop_data (dock, module_sidebars, app_data, canonical_shell)
      → load_translations → frappe/translate.py:get_messages_for_boot
      → hooks.boot_session
         → erpnext.startup.boot.boot_session
         → almdina_erp.boot.boot_session
   → extend_bootinfo
      → Frappe telemetry وuser permissions وFlow
      → ERPNext SLA وربط الموظف
      → almdina_erp.boot.extend_bootinfo
   → apps_data تُعاد كتابتها من frappe.apps.get_apps
→ frappe/www/desk.html يضمّن frappe.boot عبر orjson
→ app_include_css وapp_include_js تبقى وسوم link وscript خارجية
```

لم يُعدَّل Frappe Core ولا ERPNext Core. أداة القياس لا تستدعي `sessions.get`
لأنها تكتب كاش الـboot لكل مستخدم. تستدعي `get_bootinfo` ثم نفس التعيينات
اللاحقة، بما فيها إعادة بناء `apps_data`.

## ترتيب Hooks المدينة

| Hook | الدالة | التوقيت | الأثر |
|---|---|---|---|
| `boot_session` | `almdina_erp.boot.boot_session` | داخل `get_bootinfo` بعد بناء الأساس | سياق الصلاحيات، أيقونات الـsidebar، كتالوج لغات الواجهة |
| `extend_bootinfo` | `almdina_erp.boot.extend_bootinfo` | بعد الملاحظات والأصول وبقية الـboot | تعيد العمليات الثلاث حتى يبقى التصفية ساريًا على البيانات المتأخرة |

المساران يستدعيان `_apply_shared_shell` و`apply_sidebar_icon_catalog`
و`_apply_ui_languages`. الاستدعاء الثاني idempotent.

## الخصائص التي يكتبها تطبيق المدينة

| الخاصية | البايت (Administrator، ar) | المصدر | المستهلك | مطلوبة عند الإقلاع | موجودة في مكان آخر | التأجيل |
|---|---:|---|---|---|---|---|
| `almdina_permissions` | 2,753 | `build_permission_context` من القدرات الممنوحة | `permission_context.js` يقرأ `frappe.boot.almdina_permissions` قبل كود الـshell. التحديث اللاحق يستخدم `permission_context_service.get_permission_context`. | نعم | نقطة التحديث تستطيع إعادة البناء، لكن الرسم الأول يقرأ نسخة الـboot. | لا |
| `almdina_navigation` | 347 | نفس كائن التنقل الموجود داخل `almdina_permissions.navigation` | لا يوجد قارئ JavaScript لـ`frappe.boot.almdina_navigation`. `shared_shell.js` يقرأ `AlmdinaPermissions.navigation()`. اختبارات عقد الـboot تشترط المفتاح. | لا يوجد قارئ مباشر | نعم، داخل `almdina_permissions` | لم يُحذف. الوفر 347 B والعقد يشترط المفتاح. |
| `almdina_ui_languages` | 106 | `ui_language_catalog.almdina_ui_languages` | `almdina_language_switcher.js` | نعم، لقائمة اللغة | سجلات اللغة موجودة على الخادم | لا |
| `almdina_shared_shell` | 1 | علم مشتق من التنقل | لا يوجد قارئ JavaScript مباشر. الـshell يقرأ كائن التنقل. | لا يوجد قارئ مباشر | موجود ضمن `almdina_permissions.navigation.shared_shell` | لم يُحذف. حجمه 1 B. |
| `almdina_allowed_apps` | 0 للـAdministrator؛ داخل مجموع 8,560 B لملف المستخدم ذي الأدوار الكثيرة عندما يكون `app_only` | يُضبط فقط عند `navigation.app_only` | لا يوجد قارئ JavaScript مباشر. التصفية الفعلية تتم على هياكل Frappe قبل أن يحتاج العميل إلى هذا العلم. | البيانات اللازمة هي `module_sidebars` و`dock` بعد التصفية. | العلم يكرر اسم التطبيق. | لم يُحذف. غائب عن Administrator وصغير لبقية المستخدمين. |

`allowed_workspaces` يُكتب فقط عند تصفية حاوية `workspaces` القديمة. لم يظهر في
حمولة Administrator.

## هياكل التنقل التي تصفّيها المدينة

في جلسات `app_only` تبقي `_filter_module_sidebars` قشرات المدينة فقط، وتعيد
حساب `dock` و`entity_module` و`canonical_shell` و`home_shell`. الحاويات القديمة
`sidebar_pages` و`workspaces` و`module_wise_workspaces` تُصفّى إن وُجدت.
Administrator لا يمر بهذا المسار ويحتفظ بسجل Frappe الكامل. هذا السلوك بقي كما هو.

`apps_data` تُصفّى داخل hook المدينة ثم يستبدلها `sessions.get`، أو ما يماثله
في القياس، بنتيجة `get_apps()`. لذلك يحتوي المستند المقاس على نسخة Frappe
المعاد بناؤها. تغيير هذا الترتيب ليس إصلاح حجم: `apps_data` للـAdministrator
حجمه 374 B.

## قراء boot في الواجهة

| القارئ | بيانات boot |
|---|---|
| `permission_context.js` | `almdina_permissions` |
| `almdina_language_switcher.js` | `almdina_ui_languages` |
| `almdina_desk_sidebar_ux.js` | `module_sidebars` ثم المفتاح القديم `workspace_sidebar_item` |
| `shared_shell.js` | تنقل `AlmdinaPermissions`، مع `page_info` و`apps_data.default_path` و`app_data` |
| `almdina_locale.js` ومساعدات اتجاه محرر الألواح | `boot.lang` |
| Frappe `translate.js` | `frappe._messages`، وتُربط من `boot.__messages` داخل `desk.html` |
| Frappe `perm.js` وأدوات البحث | `user.all_read` و`user.can_read` و`user.can_search` وبقية مصفوفات الصلاحيات |

أصول Plan وCost وCNC ليست جزءًا من الـboot. المرحلة الأولى ما زالت تحمّلها عند
تفعيل الـworkspace فقط.
