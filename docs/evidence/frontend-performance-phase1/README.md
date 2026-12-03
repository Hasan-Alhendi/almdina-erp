# Phase 1 — Frontend Performance Evidence

## Change contract

- **Goal:** تقليل حمولة `getdoctype` لقائمة Door Cutting Order، مع تحميل كود النموذج
  عند فتح Form فعليًا وباستخدام Frappe content hashing.
- **In scope:** manifest، form bootstrap، bundle entry، عقود التحميل والـCI، القياس والتوثيق.
- **Out of scope:** Business Logic، الواجهة، Frappe/ERPNext Core، Cache policies، Plan/Cost/CNC lazy groups، Backend/DB.
- **Invariants:** Document Context وRecovery وPermissions وEdit Session وترتيب المصادر ودورة Form الحالية لا تتغير.
- **Localization:** رسالتا فشل التحميل فقط، مع ترجمة عربية واختبارات البوابة القائمة.
- **Permission/Data impact:** لا تغيير. لا توجد migration.
- **Rollback risk:** إعادة قائمة المصادر إلى `doctype_js` وحذف entry/bootstrap يعيدان النقل القديم دون تغيير بيانات.

## البيئة ونقطة الأساس

- Branch أثناء التنفيذ: `Develop`، دون switch أو commit.
- Base commit: `c835c0a9f1fb6c6d3d1d216f644bd0be184ebd22`.
- Frappe المثبت: `v16.60.2` عند `2df0425571ebbaed878eabc3edc5b7e7c3327ae0`.
- ERPNext المثبت: `v16.60.0` عند `886ab6ae187244e7f1b852393384ab6019d56264`.
- القياس محلي فقط على `site1.local`. لم يجر اتصال بالإنتاج أو تحكم بالمتصفح.

## السبب الجذري المثبت من Frappe

1. `frappe/desk/form/load.py:getdoctype()` يبني `get_meta_bundle()` ويعيد FormMeta
   والـChild DocType metadata وUser Settings.
2. `frappe/desk/form/meta.py:FormMeta.add_code_via_hook()` يقرأ كل مسار في
   `doctype_js` ويضم نصه إلى `__js`، ويضم `doctype_list_js` إلى `__list_js`.
3. `frappe/public/js/frappe/model/model.js:with_doctype()` يطلب نفس metadata bundle
   الذي تحتاجه ListView. لذلك تنتقل `__js` مع Metadata حتى لو لم ينفذها ListView.
4. List initialization ينفذ `__list_js` ولا ينفذ `__js`. عند إنشاء Form فقط، ينفذ
   `ScriptManager.setup()` قيمة `__js` تزامنيًا ثم يبدأ lifecycle.
5. `setup` نفسه لا ينتظر Promise من handler. بالمقابل، Form ينتظر Promise من
   `before_load` قبل `onload` وrender و`refresh`. لذلك يكون `before_load` هو seam
   المدعوم الذي يمنع نموذجًا جزئيًا دون تعديل Frappe Core.
6. `frappe.require("*.bundle.js")` يحل الاسم عبر `frappe.boot.assets_json` إلى ملف
   content-hashed، وتمنع AssetManager الطلبات المكررة. لا حاجة إلى timestamp أو loader جديد.

## الحل المختار

بقيت الوحدتان اللتان تملكان `before_load` قبل الـbundle: `AlmdinaDocumentContext`
وForm Presentation Owner. أضيف bootstrap خفيف كآخر `doctype_js` ويعيد Promise من
`before_load`. ينقل Frappe bundle واحدًا مبنيًا من المصادر الـ83 بالترتيب السابق نفسه،
ثم لا يسمح باستمرار lifecycle حتى وجود readiness marker.

عند فشل النقل، يزيل bootstrap سجل الأصل الفاشل من AssetManager وعنصر script الفاشل،
ويعرض رسالة مترجمة. إعادة فتح الطلب تعيد المحاولة بلا cache-buster. الطلبات المتزامنة
تشترك في Promise واحد؛ وبعد النجاح تصبح الزيارات التالية no-op ضمن الصفحة نفسها.

لم تتغير مجموعات Plan/Cost/Operational Files: الـregistry والـactivation lifecycle
ما زالا داخل Form bundle، أما أصول الـworkspaces الثقيلة نفسها فتبقى lazy كما كانت.

## بدائل دُرست ولم تُعتمد

- `frappe.require` داخل `setup`: غير آمن لأن ScriptManager لا ينتظر Promise للـsetup.
- التحميل داخل `refresh`: متأخر؛ تفوت handlers السابقة وقد يرسم نموذجًا جزئيًا.
- raw paths لكل مصدر: يفقد content hashing ويخلق عشرات الطلبات وترتيبًا أعقد.
- `app_include_js`: يحول كود Form إلى global cold-load ويعيد المشكلة على كل Desk page.
- تعديل Frappe Core لفصل metadata: blast radius وترقية غير ضروريين مع وجود seam مدعوم.
- timestamps أو `setTimeout`: يكسر cache أو يخفي race ولا يثبت lifecycle correctness.

## خريطة الاعتماديات

الخريطة الكاملة لكل مصدر—الترتيب، الحجم، المجموعة، globals المقدمة والمطلوبة، Form
events والـside effects وضرورة pre-init—موجودة في [DEPENDENCY_MAP.md](DEPENDENCY_MAP.md).
تُعاد توليدها دون بيانات مستخدمين بواسطة:

```bash
python scripts/analyze_dco_form_assets.py
```

ملخص مصادر الـbundle البالغ عددها 83 وحجمها المصدري 1,802,848 بايت:

| المجموعة البنيوية | الملفات | bytes |
|---|---:|---:|
| Core / lifecycle / optional integrations | 28 | 513,496 |
| Order Entry | 16 | 347,490 |
| Recovery | 11 | 314,610 |
| Drawing | 6 | 294,419 |
| Measurements | 10 | 141,654 |
| Plan integration (API/state/jobs only) | 4 | 65,154 |
| Printing | 5 | 64,601 |
| Production | 1 | 41,367 |
| Cost integration (API/state only) | 2 | 20,057 |

الملفات الثلاثة السابقة للـbundle هي Document Context وPresentation Owner وBootstrap.
العقد الآلي يمنع وجود `setup` أو `before_load` جديد داخل مصادر الـbundle حتى لا يفوت
الزيارة الأولى. بقية handlers تسجل قبل `onload`/`refresh` لأن Form ينتظر gate.

## قياسات getdoctype

أداة القياس المقروءة فقط:

```bash
bench --site site1.local execute \
  almdina_erp.tests.frontend_performance_measurement.measure_dco_getdoctype_payload
```

لا تعيد الأداة payload أو Cookies أو Tokens أو بيانات مستندات؛ تعيد أحجامًا فقط.
لأن Hook cache كان يحمل manifest القديم، أعطى القياس الأول snapshot صالحًا للحالة
السابقة. بعد `bench --site site1.local clear-cache` أعيد القياس للحالة الجديدة.

| المؤشر | قبل | بعد | الانخفاض المقاس |
|---|---:|---:|---:|
| Full simulated getdoctype response | 2,393,568 B | 508,645 B | 78.75% |
| Full response، gzip تجريبي | 387,829 B | 44,299 B | 88.58% |
| `__js` | 1,937,852 B | 52,929 B | 97.27% |
| `__list_js` | 82,053 B | 82,053 B | 0% (متوقع) |
| `__print_formats` | 26,877 B | 26,877 B | 0% (متوقع) |
| Metadata دون embedded assets | 332,803 B | 332,803 B | 0% (متوقع) |
| User Settings | 340 B | 340 B | 0% (متوقع) |

تقسيم الحالة الجديدة: primary metadata دون assets 171,281 B، Child metadata
154,604 B، `__custom_js` 49 B، وعدد metadata documents اثنان.

القياس السابق المقدم في الدراسة (≈2.29 MB / ≈402 kB gzip) متوافق مع snapshot المحلي.
الأرقام أعلاه serialization محلي وليست HTTP capture؛ Headers وطبقة ضغط الويب قد
تغير الحجم المنقول قليلًا.

## Bundle build/cache evidence

نجح `bench build --app almdina_erp` وأنتج:

- logical asset: `door_cutting_order_form.bundle.js`
- hashed URL: `/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.MMOQWTJQ.js`
- production minified: 939,633 B
- gzip تجريبي: 248,275 B

في أول فتح Form تصبح الكلفة التقريبية المضغوطة `44,299 + 248,275 = 292,574 B`
بدل 387,829 B في getdoctype القديم، مع فصل قابل للتخزين المؤقت. هذا ليس قياس Network
فعليًا ولا يثبت زمن الجاهزية. في الزيارات التالية يفترض المتصفح reuse وفق الـhash
وسياسة HTTP الفعلية؛ يجب إثبات ذلك يدويًا أدناه.

## بنية التحميل

```text
قبل:
List -> getdoctype[metadata + __list_js + 85 form sources in __js]
Form -> eval __js -> lifecycle -> existing workspace lazy groups

بعد:
List -> getdoctype[metadata + __list_js + document context + presentation + bootstrap]
Form -> awaited before_load -> hashed form bundle[83 ordered sources]
     -> onload/render/refresh -> existing Plan/Cost/CNC lazy groups
Next Form in same page -> readiness no-op; no duplicate bundle request/evaluation
```

## تغطية سيناريوهات Regression

| السيناريو | الدليل الآلي |
|---|---|
| List لا تحمل Form bundle | manifest contract: bundle ليس app include و`__js` يحوي gate الخفيف فقط |
| Direct URL / أول فتح من List / New Order | awaited `before_load` contract + lifecycle source contract؛ New Recovery runtime tests |
| الانتقال لطلب ثانٍ | readiness no-op ولا يوجد `frappe.require` ثانٍ في bootstrap simulation |
| Plan/Cost deep link | workspace activation/registry simulations تبقي groups activation-driven |
| انتقالات متزامنة أثناء التحميل | طلبا load يشتركان في Promise واحد في bootstrap simulation |
| فشل النقل وإعادة المحاولة | readiness failure يمسح Frappe executed path وscript ثم تنجح المحاولة الثانية |
| عدم تكرار hooks | bootstrap singleton + bundle readiness + existing revisit/lifecycle tests |
| setup/onload/refresh | لا `setup`/`before_load` داخل bundle؛ gate يسبق onload/refresh بعقد Frappe المثبت |
| Save وLocal Recovery | New/Edit/Cost/Offline recovery simulations + اختبارات Frappe integration |
| Permissions | permission context/action/lifecycle simulations والعقود الثابتة |
| Plan/Cost/CNC لا تحمل مبكرًا | registry/activation contracts الحالية؛ لم تتغير قوائم المجموعات |
| shared assets لا تتكرر | existing batched loader tests + frozen manifest/source parity |
| ترتيب الاعتماديات | bundle imports تطابق القائمة الموحّدة حرفيًا وبلا duplicates |

هذه الأدلة تغطي semantics على مستوى المصدر والمحاكاة وFrappe integration؛ التحقق من
Network requests وready timing الفعلي يبقى ضمن UAT اليدوي التالي.

## Manual browser benchmark (لم يُنفذ آليًا)

1. افتح Chrome DevTools يدويًا، Network، Preserve log off، Disable cache on لاختبار cold.
2. امسح Network وسجل reload لقائمة Door Cutting Order. احفظ HAR محليًا إن كان مسموحًا.
3. تحقق أن استجابة `getdoctype` لا تحتوي مصادر النموذج الثقيلة، وأن طلب
   `door_cutting_order_form.bundle.<hash>.js` غير موجود في list-only visit.
4. سجل: requests، transferred/resources، getdoctype encoded/decoded، List Ready marker
   الفعلي، Long Tasks وJS execution من Performance panel.
5. افتح أول طلب وسجل First Form Open من click/navigation حتى اكتمال `refresh` وجاهزية
   measurement surface، لا حتى `DOMContentLoaded` أو Finish فقط.
6. افتح طلبًا ثانيًا وسجل Subsequent Form Open وتحقق من عدم وجود طلب bundle ثانٍ.
7. أعد reload مع Disable cache off؛ تحقق من `(memory cache)` أو `(disk cache)` للـhash.
8. كرر Cold/Warm تحت Slow 4G، ثم Direct URL، New Order، deep link إلى Plan وCost.
9. في Request Blocking امنع hashed bundle مرة واحدة: يجب أن تتوقف Form lifecycle وتظهر
   الرسالة المترجمة؛ ألغ الحجب وأعد فتح الطلب فتنجح إعادة المحاولة.
10. راقب Plan/Cost/CNC requests: يجب ألا تظهر قبل تفعيل tab/feature المقابل.

قارن النتائج تحت نفس build، cache state، throttling، الجهاز وعدد مرات التكرار، وبلغ
median وp95 إن أمكن. لا تستخدم Finish وحده كدليل جاهزية.

## مخاطر وحدود

- لم تُقاس أزمنة List/Form أو Network requests بمتصفح بسبب حظر التحكم بالمتصفح.
- أول فتح Form يحمل bundle إضافيًا (248,275 B gzip تجريبي)؛ القياس اليدوي مطلوب لإثبات
  أثر parsing/execution والـready time، رغم أن إجمالي البايت المضغوط النظري أقل من السابق.
- فشل نقل script آمن لإعادة المحاولة. خطأ runtime داخل مصدر بعد بدء evaluation يمنع
  readiness واستمرار النموذج، لكن JavaScript لا يوفر rollback لتسجيلات تمت قبل الخطأ؛
  build/syntax/contracts تقلل هذا الاحتمال ولا تستبدل UAT.
- لم تتغير Cache headers أو response privacy. صلاحيات وبيانات المستخدم بقيت في
  الاستجابة الخاصة المعتادة وليست ضمن asset عام.

## توصيات المرحلة التالية (دون تنفيذ)

1. تنفيذ benchmark اليدوي أعلاه وتثبيت List/Form readiness marks قابلة للقياس.
2. بعد أرقام execution/profile فقط، دراسة split مستقل لأثقل cohesive owners مثل Timeline
   أو Recovery presentation؛ لا تقسيم بالاسم أو الحجم وحده.
3. قياس source-map/parse/compile cost والـLong Tasks على جهاز مصنع واقعي قبل أي split.
4. إبقاء Plan/Cost/CNC lazy contracts كما هي، وعدم تحويل Form bundle إلى app include.
