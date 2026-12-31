# 13 — Frontend Architecture

> **Status:** Canonical frontend specialization  
> **Audience:** Frontend developers, reviewers, QA, Coding AI  
> **Parent contract:** [02 — Architecture](02_ARCHITECTURE.md)  
> **Lifecycle specialization:** [15 — Project-wide Frontend Lifecycle Standard](15_FRONTEND_LIFECYCLE_STANDARD.md)
> **Freeze:** [Architecture Freeze](ARCHITECTURE_FREEZE.md)

## 1. الهدف

واجهة Almdina ERP هي **Presentation / Interface Adapter** فوق Clean Architecture العامة للمشروع. هذا المستند لا ينشئ Architecture موازية، ولا يغيّر Business Rules أو Authorization أو Lifecycle؛ بل يحدد كيف يجب تنظيم JavaScript/CSS وصفحات Frappe بحيث تبقى الواجهة قابلة للصيانة والاختبار دون أن تتحول إلى مصدر ثانٍ لقواعد العمل.

الأهداف العملية:

- تعديل Feature في الواجهة دون إفساد Feature غير مرتبط.
- إبقاء Server/Application/Domain مصدر الحقيقة للقرارات التشغيلية والأمنية.
- جعل State وAsync lifecycle وDOM ownership واضحين.
- منع تراكم CSS أو Event handlers أو MutationObservers المتنافسة.
- الحفاظ على Arabic-first UI، RTL، responsiveness، keyboard/touch accessibility، وحالات loading/error/empty/dirty بشكل احترافي.
- تنفيذ Refactor تدريجي يحافظ على الشكل والسلوك أولًا، ثم تحسين UI/UX بشكل مستقل ومقصود.

لا يوجد قرار في هذه المرحلة لإدخال React أو Vue أو أي Framework واجهات جديد. Frappe/JavaScript الحالي يبقى التقنية الأساسية ما لم يُعتمد تغيير معماري منفصل عبر ADR.

هذه الوثيقة تبقى المرجع الأعلى لتنظيم الواجهة. العقود المتخصصة لـmount/activation/identity/async cleanup حسب نوع الـsurface موثقة في [15 — Frontend Lifecycle Standard](15_FRONTEND_LIFECYCLE_STANDARD.md)، دون فرض implementation واحدة على Frappe Pages وForms وLists وReports وSpecial Workspaces.

## 2. اتجاه الاعتماد في الواجهة

```mermaid
flowchart TB
    ENTRY[Frappe Page/Form/List entry] --> CTRL[Page / Feature Controller]
    CTRL --> ACT[Actions / Use-case coordinator]
    CTRL --> STORE[State Store]
    CTRL --> SEL[Selectors / View Models]
    CTRL --> VIEW[Components / Renderers]
    ACT --> API[Frontend API Adapter]
    ACT --> STORE
    SEL --> STORE
    VIEW --> SEL
    CSS[Feature-owned CSS] --> VIEW
    API --> SERVER[Whitelisted Service / Server API]
```

القاعدة: **الـUI يتجه نحو Server boundaries؛ لا يعيد بناء Domain rules داخل المتصفح.**

## 3. الوحدات ومسؤولية كل واحدة

### Entry / Bootstrap

هو Composition Root للصفحة أو الـForm feature:

- يسجل `on_page_load` أو Frappe hooks المطلوبة.
- ينشئ Controller ويحقن dependencies اللازمة.
- يبدأ lifecycle فقط.
- يبقى صغيرًا ولا يحتوي Business Logic أو HTML ضخمًا أو CSS أو endpoint-specific workflows.

### Controller

يمتلك lifecycle وتنسيق الصفحة:

- initialization / refresh / dispose.
- الانتقال بين UI modes.
- ربط Actions بالRenderers.
- تنسيق loading/error/empty states.
- إدارة page/document identity عند العمليات غير المتزامنة.

لا يصبح Controller مستودعًا لكل HTML وAPI وCSS في الملف نفسه.

### Frontend API Adapter

يمتلك اتصال subsystem بالخادم:

- أسماء endpoints في مكان واحد.
- بناء request payloads الفنية فقط.
- توحيد `frappe.call` وتحويل response envelope إلى payload واضح.
- لا يقرأ أو يغيّر DOM.
- لا يقرر من يملك صلاحية Business action؛ الخادم هو authority.

### Store / State

يمتلك mutable client state لصفحة أو Feature:

- يوجد **مالك واحد** لكل state mutable.
- لا تُنسخ derived values إلى state إذا أمكن اشتقاقها.
- dirty state يستخدم baseline/working model أو آلية صريحة مكافئة.
- لا يستدعي API ولا يلمس DOM.
- globals تستخدم فقط للعقود العامة المقصودة والمثبتة معماريًا، وليست مخزن state افتراضيًا.

### Selectors / View Models

دوال خالصة قدر الإمكان:

- تحويل state/server payload إلى بيانات جاهزة للعرض.
- filtering/sorting/grouping/derived labels.
- لا API ولا DOM ولا side effects.
- يجب أن تكون قابلة للاختبار بـNode دون Frappe كامل عندما يكون ذلك عمليًا.

### Actions

تنسق intent المستخدم مع API وStore:

- تمنع duplicate submit/save عند الحاجة.
- تطبق latest-request-wins أو cancellation semantics عندما يمكن أن تصل الاستجابات بترتيب مختلف.
- تحدث Store بعد نجاح الخادم.
- تعرض failure state عبر Controller/UI contract.
- لا تنسخ قواعد lifecycle أو authorization من Server إلى JavaScript.

### Components / Renderers

تملك presentation والتفاعل المحلي فقط:

- HTML/view rendering.
- event callbacks المحلية.
- focus/accessibility attributes.
- لا تستدعي `frappe.call` مباشرة في target architecture.
- لا تستخدم Role names لتقرير Business permissions.
- لا تخزن state عام غير مملوك لها.

### Styles

- لكل Feature/Page مالك style واحد واضح.
- CSS غير البسيط يكون asset خارجيًا، وليس `style.textContent` داخل Controller، في target architecture.
- Shared CSS يقتصر على primitives مشتركة فعلًا؛ لا يملك selectors خاصة بFeature واحدة.
- لا يُنقل CSS لمجرد النقل إذا كان ذلك سيغيّر cascade/runtime behavior دون tests؛ extraction يجب أن يكون محافظًا على الشكل.

## 4. القواعد المعيارية المحمية

هذه المعرفات ثابتة وتستخدمها اختبارات Architecture. تغيير معناها Contract change مقصود، وليس تعديلًا عابرًا.

### `FE-ARCH-001` — Frontend is an outer layer
الواجهة Presentation Adapter؛ لا تعتمد Domain/Application على ملفات page/public JS/CSS.

### `FE-ARCH-002` — One owner for mutable state
كل mutable state له owner واحد. لا توجد نسخ متنافسة من نفس الحقيقة بين globals وDOM وcontroller state.

### `FE-ARCH-003` — One API boundary per subsystem
الـendpoint names و`frappe.call` الخاصة بالـsubsystem تتجمع خلف API adapter عند migration، ولا تنتشر داخل leaf renderers/components.

### `FE-ARCH-004` — Derived data belongs to selectors
Filtering/sorting/grouping/view-model derivation تكون pure selectors حيثما أمكن بدل تكرارها داخل render functions وevent handlers.

### `FE-ARCH-005` — Leaf UI has no business authority
Component/renderer لا يقرر lifecycle أو authorization ولا يستبدل قرار الخادم.

### `FE-ARCH-006` — Server authorization is authoritative
Capabilities/action booleans/server scope هي مصدر السلطة. إخفاء زر في المتصفح UX فقط وليس Security boundary. يمنع Role-name authorization مثل `frappe.user_roles` أو افتراض أن `System Manager` يملك صلاحيات المعمل.

### `FE-ARCH-007` — Async results must be current
أي request يمكن أن يصبح stale يحتاج request-id/latest-wins أو cancellation أو document/page token. لا يجوز لاستجابة قديمة أن تعيد رسم سجل/طلب/وضع لم يعد هو الحالي.

### `FE-ARCH-008` — Events, timers and observers have lifecycle ownership
Event handlers وtimers وMutationObservers تكون idempotent أو قابلة للتنظيف ومملوكة لسطح محدد. لا يُنشأ Observer ثانٍ لنفس surface كحل دائم لمنافسة Observer أول.

### `FE-ARCH-009` — One style owner per feature
لا يملك shared shell CSS خاصًا بFeature محلية بعد اكتمال migration. Inline style injection الموجود حاليًا يعد migration debt، لا pattern جديدًا.

### `FE-ARCH-010` — Arabic-first professional UX
النصوص القابلة للترجمة تمر عبر `__()` في الواجهة و`_()` في الطبقات الخارجية وJinja. العربية تبقى اللغة الافتراضية عند غياب لغة المستخدم أو لغة الموقع. الاتجاه يأتي من لغة الصفحة: `rtl` لـ `ar` و`he` و`fa` و`ps`، و`ltr` لغير ذلك. المقاسات والأرقام والمعرفات الفنية تبقى `direction: ltr`.

`window.AlmdinaLocale` يقرأ اللغة والاتجاه فقط ويفوّض الترجمة إلى `__()`، ولا يملك قاموسًا. `domain/` و`application/` لا يستوردان Frappe ولا دوال الترجمة؛ يُرجعان رموز أخطاء ثابتة وتُترجم في Service أو العرض.

**Localization by Design — عقد إلزامي لكل Feature/Fix:** أي ميزة أو إصلاح يضيف أو يغيّر نصًا يملكه التطبيق وموجّهًا للمستخدم يجب أن يربطه بمسار الترجمة الرسمي من لحظة التنفيذ، **حتى لو لم تُذكر الترجمة في الطلب**. يشمل ذلك الأزرار، العناوين، تسميات الحقول والخيارات، القوائم، placeholders، التلميحات، رسائل التأكيد والنجاح والخطأ والتحميل والحالات الفارغة، النصوص المساعدة وARIA/accessibility، التقارير، الطباعة وPDF، ورسائل النظام الآلية. ينطبق العقد على واجهات Frappe وJavaScript وPython/Jinja دون إنشاء محرك ترجمة موازٍ.

- استخدم **مفاتيح نصية إنجليزية مستقرة** مع `__()` أو `_()` في طبقة العرض/الحدود الخارجية، ووفر الترجمة العربية في `translations/ar.csv` لكل مفتاح جديد لا تغطيه ترجمة Frappe الرسمية بالفعل. لا تُنشئ تكرارات أو أسماء مفاتيح مصطنعة، واحفظ placeholders والسياق عند الحاجة.
- تُترجم **تسميات العرض فقط**؛ لا تُترجم القيم الداخلية أو مفاتيح الحالة أو أسماء المستندات أو مدخلات المستخدم والعملاء أو النصوص المحفوظة في بياناتهم تلقائيًا. استخدم IDs مستقرة عندما تأتي التسميات من catalogs أو خيارات مخزنة.
- احترم `rtl/ltr` بحسب اللغة الفعلية. لا تستخدم `isArabic()` لاختيار النص، ولا `MutationObserver` لتبديل كلمات DOM، ولا `dir="rtl"` ثابتًا لتطبيق كامل؛ تبقى المقاسات والمعرّفات الفنية LTR.
- أي تغيير في النصوص الظاهرة يضم اختبارات/أدلة مناسبة لمفاتيح الترجمة، placeholders، واتجاه العرض بالعربية والإنجليزية، وأي لغة إضافية يطالها التغيير. يجب عدم اعتبار ميزة ظاهرة للمستخدم مكتملة قبل تحقق هذا العقد. الاستثناءات للبيانات التي لا يملك التطبيق ترجمتها تُوثّق ولا تُستخدم لإخفاء نص واجهة ناقص.

إضافة لغة جديدة لا تحتاج فرعًا برمجيًا خاصًا بها:

1. فعّل اللغة من DocType `Language` في Frappe.
2. أضف `translations/<language-code>.csv` بمفاتيح إنجليزية مطابقة للنص في الكود، والترجمة في العمود الثاني. العمود الثالث سياق اختياري عندما يختلف معنى المفتاح نفسه.
3. عيّن `User.language` للمستخدم، ثم نفّذ `bench build` و`bench --site <site> clear-cache`.
4. تحقق من `AlmdinaLocale.direction()` ومن مستند طباعة: `lang` و`dir` يتبعان اللغة، والمقاسات تبقى LTR.

ترجمة الواجهة ليست ترجمة بيانات المستخدم. أسماء مراحل الإنتاج وأنواع القشاط والنصوص التي أدخلها المستخدم تبقى كما خُزنت. لا تُضاف فروع `isArabic()` لاختيار النص، ولا ترجمة عبر `MutationObserver`.

### `FE-ARCH-011` — Respect bounded frontend subsystems
Special Shape Documentation يحتفظ ببنيته `domain/application/infrastructure/presentation`. لا تُفرض عليه بنية Frappe Page لمجرد توحيد الأسماء، ولا تُدخل هندسة التصنيع إلى عقد التوثيق.

### `FE-ARCH-012` — Structural refactors are visually neutral first
فصل API/Store/Renderer/CSS لا يُخلط في نفس الخطوة مع redesign غير ضروري. أول migration يحافظ على behavior وUI قدر الإمكان؛ تحسين UI/UX يأتي بChange مستقل قابل للمراجعة.

### `FE-ARCH-013` — Pure frontend logic is directly testable
Store/selectors/actions الخالصة تحصل على Node/unit tests عند استخراجها، إضافة إلى source/ownership contracts والـintegration regressions الحالية.

### `FE-ARCH-014` — Runtime asset ownership/order is preserved
`almdina_erp/frontend_assets.py` يبقى مالك asset manifest. ترتيب DCO assets والـdual-load allowlist والعقود في `public/js/door_cutting_order/ARCHITECTURE.md` لا تتغير أثناء local extraction إلا بتغيير dependency مقصود واختبارات مناسبة.

### `FE-ARCH-015` — No framework rewrite by stealth
لا يتم إدخال frontend framework أو bundling/state platform جديد كجزء جانبي من cleanup. أي تغيير تقني واسع يحتاج سببًا معماريًا وADR منفصلًا.

### `FE-ARCH-016` — Almdina Design System is scoped, not a Frappe rewrite
الهوية البصرية لـ Almdina تعيش في طبقة Presentation مركزية ومحدودة النطاق:

| الطبقة | الملف | الدور |
|---|---|---|
| Ownership | [`docs/design_system/TOKEN_OWNERSHIP.md`](../design_system/TOKEN_OWNERSHIP.md) | من يملك `alm-*` مقابل feature namespaces |
| Tokens | `public/css/almdina_design_tokens.css` | brand/semantic + type size/weight + spacing + radius + shadow + status |
| Typography | `public/css/almdina_typography.css` | عائلات الخط و`@font-face`. المقاس والوزن يبقيان في tokens. التفعيل عبر `--font-stack: var(--alm-font-family-ui)` في جسر Desk وحزمة المصادقة. نصوص المعاينة وSVG وCanvas على الشاشة تقرأ `--alm-font-family-ui`. مستندات الطباعة تستخدم مكدس TTF في `public/fonts/masar-print/manifest.json` ولا تقرأ هذا المتغير. مسارات Noto Naskh الهندسية تبقى خارج هذا التفعيل |
| Components | `public/css/almdina_components.css` | `.alm-btn-*` / `.alm-control` / `.alm-empty` / `.alm-card` / `.alm-panel` / `.alm-badge` / `.alm-status` / `.alm-state` / `.alm-actions--compact` |
| Patterns | `public/css/almdina_patterns.css` | `.alm-page-intro` / `.alm-toolbar` / `.alm-summary-*` / `.alm-section-header` |
| Page templates | `public/css/almdina_page_templates.css` | `.alm-page--admin` / `--workbench` / `--list` / `--transaction` |
| Builder | `public/js/almdina_ui.js` | `button()` / `empty()` / `badge()` / `status()` / `state()` / `control()` / `filterGroup()` |

**القواعد:**

- كل Surface جديد أو migrated يضع shell/container تحت `.almdina-ui`.
- الأزرار الأساسية/الخطرة/النجاح تُبنى عبر `AlmdinaUi.button()` — لا `class="btn btn-primary"` في surfaces مهاجرة.
- ألوان العلامة التجارية تقرأ `var(--alm-primary, #172033)` أو aliases مشتقة (`--sf-primary`, `--prw-primary`) — لا `var(--primary, #2490ef)`.
- Feature CSS لا يعيد تعريف radius/shadow/typography/spacing/status scales؛ يقرأ `--alm-*` أو يعمل alias إليها.
- Admin Console surfaces تستهلك Patterns المشتركة عبر dual-class (`aps-hero alm-page-intro`) وتبقي Feature classes لـhooks/layout فقط.
- Workbench: نظرة Factory Master Data العامة تستهلك نفس Patterns (`prw-hero alm-page-intro` / `prw-summary alm-summary-grid` / `prw-toolbar alm-toolbar`) و`AlmdinaUi.status()` / `badge()` / `.alm-state`؛ محرر المسار (stage rail/library) يبقى domain layout غير مهاجَر بعد.
- Lists (Type A): المقاييس الثابتة (typography/spacing/radius/shadow) على `:root` لتقرأها قوائم Frappe الأصلية بدون `.almdina-ui`؛ `almdina_list_table.css` يملك chrome الصفوف عبر tokens، و`almdina_page_templates.css` يملك canvas القائمة. CSS قائمة DCO مؤجَّل إلى خطوة DCO.
- Workbench: Shop Floor يستهلك `alm-page-intro` / `alm-toolbar` وtokens الحالة والـradius/shadow؛ أعمدة Kanban وبطاقات الإنتاج والسحب تبقى freeze.
- كل surface يعلن عائلة صفحته عبر `.alm-page--admin|workbench|list|transaction`؛ Feature CSS لا يعيد تعريف max-width/shell rhythm الأساسي.
- Shared DS CSS لا يحتوي Feature selectors (`.apc-*` / `.dco-*` …)؛ allowlist في `test_design_system_contract` فارغ منذ Phase 6 ويجب أن يبقى فارغًا.
- لا override selector-based لـ `body .btn-primary` داخل `almdina_components.css`.
- **Frappe Desk bridge (DS-10):** `public/css/almdina_desk_theme.css` يربط متغيرات Desk بـ `--alm-*` باتجاه واحد. `--btn-primary` ← `--alm-action` (منفصل عن `--alm-primary` للشريط الجانبي). `--font-stack` ← `--alm-font-family-ui`. لا تُثبَّت `--btn-primary: var(--alm-primary)` على Light+Dark معًا — نص `.btn-primary` في Dark يعتمد `--neutral` الأسود.
- Brand primitives (`--alm-primary` …) تعيش على `:root` + `.almdina-ui` في `almdina_design_tokens.css` حتى يكفي تعديل hex واحد للـDesk وAlmdina surfaces معًا. لا تُفتحّن `--alm-primary` عالميًا لإصلاح نص زر.
- **Theme boards:** Frappe يملك `data-theme`؛ Light surfaces على `:root`/`[data-theme="light"]` فقط، وDark على `[data-theme="dark"]` فقط. لا تُثبَّت ألوان الأسطح على `.almdina-ui` (انظر `TOKEN_OWNERSHIP.md` + `LIGHT_THEME_PIN.md`).
- تغيير اللون الأساسي يتم من `--alm-primary` في tokens فقط، ثم `bench build --app almdina_erp` + `clear-cache` (ومع bump `?v=` على مسارات CSS المتغيرة إن لزم).
- Design System migration تبقى presentation-only: لا تغيّر Domain/Application/Services أو capabilities أو lifecycle.

**استثناءات مسجّلة (allowlist):**

- `notes.css` — spinner/notes presentation contract منفصل.
- `door_cutting_order_mobile_list.css` — list cards identity contract (`#2563eb`) مستقل عن admin surfaces.
- (Phase 6) لم يعد هناك Feature selectors في `almdina_components.css`: tabs الخطة يملكها plan-content owner، وشريط تعديل التبويب يستخدم `.alm-actions--compact`.
- DCO JS style injection (FE-ARCH-009) مجمّد بـratchet `DCO_STYLE_INJECTION_DEBT`: لا module جديد يحقن `<style>`، وكل نقل إلى CSS ثابت تغيير عقد صريح لأن عدة قواعد مثبّتة باختبارات feature.

**Gate:** `almdina_erp.tests.test_design_system_contract` + `almdina_erp/tests/js/almdina_ui.test.js`.

### `FE-ARCH-017` — Frappe widget migration is incremental, themed, and domain-aware

بعد DS-10، أي استبدال لعناصر HTML generic بـ Frappe Controls يتم **surface-by-surface** وليس rewrite شاملًا.

| الطبقة | الملف / API | الدور |
|---|---|---|
| Control wrapper | `public/js/almdina_ui.js` → `AlmdinaUi.control()` / `AlmdinaUi.filterGroup()` | thin adapter فوق `make_control` / `FieldGroup` + `dispose()` |
| Control theme | `public/css/almdina_components.css` → `.alm-control` / `.alm-filter-group` | tokens + focus ring داخل `.almdina-ui` |
| Pilot surface | `page/factory_plan_archive/…`, `public/js/factory_workforce/`, `public/js/shop_floor_inbox/`, `page/factory_master_data/`, `public/js/factory_permissions/`, `cutting_plan/secure_dxf_upload.js` | search/filter → `Data`/`Select`/`FieldGroup`; entity pickers → `Link`; secure file staging → `AlmdinaUi.fileUploader(preset: securePrivate)` |

**القواعد:**

- Generic inputs/filters/selects في admin pages تُبنى عبر `AlmdinaUi.control()` — لا `<input>` / `<select>` خام في surfaces مهاجرة.
- أزرار شريط الصفحة العامة (تحديث، إنشاء، إجراء رئيسي) تُسجَّل عبر Frappe Page API (`set_primary_action` / `add_inner_button`) — لا duplicate داخل hero/toolbar HTML.
- كل control يُنشأ داخل `.almdina-ui` ويُنظَّف عبر `dispose()` عند `on_page_hide` أو قبل إعادة mount.
- Domain visualization (measurements grid, cutting plan board, permission matrix, special-shape workspace, shop-floor cards) **freeze** — لا تُستبدل بـ Frappe widgets.
- Dialogs تبقى `frappe.ui.Dialog` + field definitions؛ `prompt` لحقول structured **ممنوع** في admin surfaces المهاجرة (DS-14) — استخدم Dialog + control/HTML domain-aware (مثل worker dropdown في Shop Floor، Attach في Permissions import).
- رفع الملفات generic يمر عبر `AlmdinaUi.fileUploader()` مع preset `securePrivate` حيث يلزم staging آمن بلا document attach مبكر (DS-17)؛ JSON import في Permissions يبقى Dialog + Attach.
- Theme يبقى `--alm-primary` + desk bridge؛ الاستبدال لا يلغي `FE-ARCH-016`.

**Gate:** `test_design_system_contract` + `almdina_ui.test.js` + surface-specific lifecycle tests عند الحاجة.

**استثناءات مسجّلة (allowlist):**

- Domain surfaces المذكورة في freeze أعلاه.
- `notes.css`, `door_cutting_order_mobile_list.css` — كما في FE-ARCH-016.

## 5. Async وRace Conditions

كل Controller/Action يجب أن يسأل: هل يمكن للمستخدم تغيير الصفحة أو الـrecord أو filter أو mode قبل وصول الاستجابة؟ إذا نعم، فهناك stale-response risk.

الأنماط المقبولة:

- monotonically increasing `requestId` مع مقارنة قبل commit/render.
- document identity/generation token مثل `AlmdinaDocumentContext` في DCO.
- `AbortController` عندما تكون طبقة النقل قابلة للإلغاء.
- operation token لعمليات save/import/preview المتداخلة.

لا يكفي أن request “غالبًا سريع”. يجب حماية ownership عند وجود race محتمل.

## 6. Event / DOM lifecycle

- registration يجب أن يكون idempotent أو يقابله dispose واضح.
- delegated events تستخدم عندما يعاد بناء subtree كثيرًا.
- لا تستخدم `stopImmediatePropagation()` كحل معماري جديد إلا لحاجز compatibility مؤقت موثق ومختبر.
- MutationObserver يستخدم للضرورة، مع owner واحد لنفس surface وحدود mutation ضيقة.
- `setTimeout`/`requestAnimationFrame` المرتبطان بوثيقة يجب ألا يرسمَا وثيقة أصبحت قديمة.
- إعادة زيارة Frappe Page يجب أن تحترم unsaved/dirty state ولا تستبدله بتحميل تلقائي.

## 7. Authorization في الواجهة

Frontend يستهلك فقط القرارات المناسبة للعرض:

```text
Server capability/action/scope
        ↓
Frontend context / API payload
        ↓
Button visibility + enabled state + explanation
```

ممنوع أن يصبح المسار:

```text
Role name in browser
        ↓
Business permission decision
```

إذا كان endpoint محميًا، يبقى محميًا حتى لو استُدعي يدويًا دون UI. وإذا أُخفي زر، فهذا لا يمنح أي ضمان أمني وحده.

## 8. UI/UX quality contract

Professional UI لا يعني المزيد من animation أو cards؛ يعني واجهة متوقعة وواضحة ومناسبة لسياق المصنع.

لكل surface نراجع:

- **Hierarchy:** primary action واضح، secondary actions أقل بروزًا.
- **Feedback:** loading/error/empty/disabled/dirty states، وكذلك save/processing/success، مرئية ولا تعتمد على التخمين.
- **Density:** desktop يستفيد من العرض، mobile يعيد ترتيب المحتوى بدل تصغيره فقط.
- **Input safety:** لا يعاد render أثناء الكتابة بطريقة تفقد focus أو تحذف أحرفًا.
- **Navigation:** reopening/revisit يعرض record الصحيح ولا state من record سابق.
- **Accessibility:** focus order، keyboard actions، labels/ARIA عند الحاجة، touch targets مناسبة.
- **Localization:** Arabic-first وRTL، مع عدم كسر النصوص الطويلة أو البريد/الأرقام LTR داخل RTL.
- **Motion:** الحركة وظيفية وقابلة للتقليل عند `prefers-reduced-motion` عندما تكون موجودة.

## 9. Subsystems الموجودة وحدودها

### Door Cutting Order

الـownership الحالي تحت:

`almdina_erp/public/js/door_cutting_order/`

هو Contract قائم. راجع `public/js/door_cutting_order/ARCHITECTURE.md`. F6 يستهدف hotspots داخل owners الحالية ولا يعيد بناء شجرة DCO ولا يخلط path moves مع business changes.

### Special Shape Documentation

هو bounded frontend subsystem بطبقات خاصة به تحت `public/js/special_shape_documentation/`. عقد الوثيقة والقلم الذكي والأشكال لا تعتمد DOM/Frappe، والـpresentation/infrastructure في الخارج. محول السكانر المحلي يقع في `infrastructure/scanner_bridge.js` ولا يعرف Frappe أو نموذج الوثيقة؛ الـcontroller يمرر ملفه إلى `WorkspaceApi` القائم. النظير على Windows تطبيق مستقل تحت `tools/almdina_scanner_bridge` يفصل سياسة الـOrigin والبروتوكول عن Tcp/WIA وواجهة شريط النظام، ويبدأ تلقائيًا بعد تثبيت per-user. هذا السطح يملك توثيق طلب العميل فقط؛ `special_shape_geometry_json` وDXF يبقيان في مسار التصنيع المستقل.

### Permission Context / shared infrastructure

Cross-app modules مثل `permission_context.js` وshared helpers قد تكون أكبر من ملف عادي لكنها لا تُقسّم لمجرد الحجم. معيار التقسيم هو **cohesion + ownership + testability** لا عدد الأسطر.

### Frappe admin pages

Factory Permissions / Workforce / Production Settings / Master Data / Plan Archive مهاجَرة إلى Almdina Design System (`.almdina-ui` + `AlmdinaUi.button()` + `--alm-primary`). Plan Archive search field مهاجَر أيضًا إلى `AlmdinaUi.control()` (`FE-ARCH-017`). أي surface جديد في هذه العائلة يلتزم `FE-ARCH-016` و`FE-ARCH-017` من اليوم الأول.

### Shop Floor

يحتفظ server-side scope والـrequest freshness الحاليين. الهدف لاحقًا فصل API/state/selectors/Kanban/list/actions وتوحيد style ownership، لا تغيير من يرى ماذا أثناء refactor.

## 10. Migration sequence

1. **F2 — Architecture Contract:** هذا المستند + CI contract، بدون runtime change.
2. **F3 — Minimal Shared Foundation:** helpers صغيرة فقط للتكرار المثبت (API/request/lifecycle/loading/style loading)، بلا mini-framework.
3. **F4 — Admin Frontend Family:** Permissions ثم Workforce ثم Production Settings؛ extraction أولًا ثم UI improvements المستقلة.
4. **F5 — Shop Floor:** state/API/selectors/render ownership مع الحفاظ على server scope وKanban/list behavior.
5. **F6 — DCO Targeted Cleanup:** hotspots فقط داخل feature owners الحالية؛ patches تزال فقط بعد توحيد owner واختبارات regression.
6. **F7 — Frontend Quality Gate:** يرفع القواعد التي أثبتتها migrations إلى CI أشد صرامة.

## 11. Anti-patterns

لا نضيف كودًا جديدًا على شكل:

```text
one page file
├── huge CSS string
├── endpoint names
├── mutable state
├── authorization guesses
├── rendering
├── business calculations
├── observers/timers
└── all event handlers
```

ولا نعالج التعقيد بواسطة:

- global mutable state بلا owner.
- duplicated server formulas في JS.
- Role-name authorization.
- CSS selector عالمي لإصلاح Feature محلية.
- Observer جديد لإبطال Observer سابق كحل دائم.
- reload كامل كبديل لإدارة state صحيحة.
- silent catch يخفي failure ويترك UI قديمة.
- refactor + redesign + business change في Commit واحد.

## 12. Definition of Done لأي Frontend migration

يعتبر subsystem migrated عندما:

1. ownership لكل state/API/render/style/event واضح.
2. leaf presentation لا يملك server business authority.
3. stale async response لا يستطيع رسم context قديم.
4. events/observers/timers لا تتضاعف مع refresh/revisit.
5. CSS له owner واضح ولا يتسرب من shared layer إلى feature محلية.
6. behavior/security/lifecycle contracts بقيت دون تغيير ما لم يكن التغيير مطلوبًا صراحةً.
7. structural extraction له tests، وpure logic اختُبر مباشرة حيثما أمكن.
8. Arabic/RTL/responsive/keyboard/touch states لم تتراجع.
9. asset ownership/order والعقود المجمدة بقيت سليمة.
10. Static/Security/Frappe v16 gates المناسبة خضراء قبل الدمج.

## 13. قاعدة المراجعة

عند مراجعة أي Frontend PR، لا تسأل فقط “هل يعمل؟”. اسأل أيضًا:

- من يملك هذه الحقيقة؟
- هل هذا القرار Presentation أم Business rule؟
- هل يمكن لاستجابة قديمة أن تصل بعد context جديد؟
- من ينظف هذا event/observer/timer؟
- لماذا هذا CSS هنا، ومن يملكه؟
- هل يمكن اختبار المنطق دون DOM/Frappe؟
- هل فصلنا structural change عن visual/business change؟

إذا لم توجد إجابة واضحة، فالمشكلة Architecture حتى لو بدا الـUI صحيحًا اليوم.

## 14. Door Cutting Order form asset boundary

JavaScript الخاص بنموذج Door Cutting Order لا يعيش كقائمة كبيرة داخل `__js`. يملك
`frontend_assets.py` ثلاثة pre-form assets فقط: Document Context وForm Presentation
Owner وlightweight asset bootstrap. يعيد bootstrap Promise من `before_load`، فينتظر
Frappe اكتمال `door_cutting_order_form.bundle.js` قبل `onload` وrender و`refresh`.

ملف الـbundle entry يجمع مصادر النموذج المعيارية بالترتيب المجمد في
`door_cutting_order_form_bundle_sources`. لا يجوز إضافة handler من نوع `setup` أو
`before_load` إلى مصدر داخل الـbundle؛ يجب أن يكون أي owner يحتاج تلك المرحلة ضمن
pre-form boundary وبعقد صريح. لا يُنقل الـbundle إلى `app_include_js`، ولا تستخدم raw
asset paths أو timestamps: الاسم المنطقي يحل عبر Frappe إلى content hash.

Plan وCost وOperational Files تبقى lazy خلف Workspace Asset Registry. Form bundle
يحمل تكاملها الخفيف فقط، ولا يمنح تحميله حق تحميل workspace groups قبل activation.

ملفات Desk العامة التي كانت تُطلب فرديًا تبقى مصادرها مستقلة في
`app_include_js_sources` و`app_include_css_sources`. النقل إلى المتصفح يتم عبر
`almdina_global.bundle.js` و`almdina_global.bundle.css` فقط، وبالترتيب نفسه.
لا يُنقل Form bundle إلى هذا المسار. CSS العام مكتوب للعربية والإنجليزية معًا،
لذلك entry الخاص به يمنع `rtlcss` من قلبه مرة ثانية.
