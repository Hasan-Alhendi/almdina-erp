# 06 — خريطة البيانات والواجهات

> **Status:** Canonical map  
> **Audience:** التشغيل، support، developers

هذه ليست Data Dictionary لكل Field. هدفها أن يعرف القارئ **أين توجد الحقيقة وأي واجهة تخدمها**.

## 1. الـAggregates/DocTypes الأساسية

| المجال | البيانات الأساسية | أين تُستخدم | ملاحظة |
|---|---|---|---|
| الطلب | `Door Cutting Order` + details | Form/List + خدمات الطلب | المحور المركزي |
| خطة القص | `Cutting Plan` + pieces/sources | Order planning / archive / print | Approved snapshot له قواعد immutability |
| الملفات التشغيلية | `CNC Operational File` + operations/paths، و`CNC Tool Preset`، و`CNC Machine` | تاب الطلب «الملفات التشغيلية»، وصفحة إعدادات لوح CNC، وصفحة «إدارة الملفات التشغيلية» | يعرض ألواح الخطة المعتمدة ويعيد رسمها بمكوّن خطة القص. أبعاد `CNC Machine` بالسنتيمتر تملك سطح وضع اللوح فقط، ومعها صفر العمل عند إحدى الزوايا الأربع والمصادمان المقابلان لها. إعداد اللوح يعرض جهتي المصادم وقياسيهما ويحفظهما على اللوح. القياس الأصغر من الفراغ يترك فراغًا على الجهتين. الواجهة لا ترسل إزاحة يثق بها الخادم. `Center` يُرفض عند توليد ملف جديد. مسار مركز الريشة المعتمد يجوز أن يخرج عن هذا السطح بسبب تعويض نصف القطر أو امتدادات المسار، دون حقول امتداد ودون إدخال حدود حركة غير مسجلة في البصمة، ودون حذف Toolpath snapshots أو إعادة كتابة NC سابق. تعديل صفر العمل أو المصادم يغيّر `settings_fingerprint`. `settings_revision` يملك optimistic concurrency للبيانات المحفوظة، بينما `settings_fingerprint` يملك هوية إعدادات التشغيل الفعلية ولا يعمل كقفل نافذة. إعداد الريشة الأساسي على الطبقة، والمسار يرثه ما لم يُخصَّص. اللوح الذي يستخدم إعداد المصنع يرث تغييره لاحقًا، والاختيار الخاص باللوح أو بالمسار يبقى. بروفايلات ArtCAM تُدار عبر `CNC Machining Profile`، وربط المتجهات يبقى على اللوح ويحتفظ بنسخته المحلية. يحسب برنامج حركة وسيطًا للمعاينة من مراكز القص المعتمدة ومسارات التفريز المحسوبة بإعدادات الريشة. صيغة الملف التشغيلي حقل إلزامي على `CNC Machine`، وإعداد اللوح لا يعرضها. التوليد الجديد يقرأ الصيغة من الماكينة فقط. التوليد يعيد ملفًا متحققًا للتنزيل عند الطلب ولا يحفظ نسخة NC دائمة. لا يغيّر القص أو الاعتماد |
| المسارات | `Production Routing` + stage definitions | Master Data / settings | المراحل قابلة للضبط |
| التنفيذ | `Production Stage` + events | Shop Floor | Current assignment وstatus |
| القشاط | `Edge Banding Type` | Order entry / master data | rates/defaults وفق الصلاحية |
| الإعدادات | `Almdina ERP Settings` | Production settings | أقسام settings بصلاحيات منفصلة |
| الصلاحيات | Role + Almdina capability state/audits | Factory Permissions | Capability matrix authority |
| المستخدمون | Frappe `User` | Factory Workforce | لغة الواجهة هي `User.language` من اللغات المفعّلة في `Language`. أسماء البيانات التي يدخلها المستخدم، مثل اسم مرحلة أو نوع قشاط، لا تُترجم |
| العملاء | Frappe `Customer` | Master Data / orders | CRUD محمي بCapabilities |

## 2. Workspaces الرئيسية في المصدر

- `Almdina ERP`
- `Almdina Control Center`
- `Shop Floor`
- `Almdina Settings`
- `Almdina Go Live`

Visibility يجب أن يأتي من permission context/capabilities، لا من نسخ Workspace منفصل لكل اسم Role.

## 3. صفحات مهمة

### يومية/إدارية

- `shop_floor_inbox`: Inbox/Archive للعامل والإنتاج.
- `factory_permissions`: إدارة Capability matrix/roles. حقل اختيار الدور يطلب حتى 100 نتيجة حتى لا يبقى محصورًا بأول 10 نتائج الافتراضية في Frappe Link؛ البحث بالاسم يبقى متاحًا إذا زاد العدد.
- `factory_workforce`: المستخدمون وإسناد الأدوار.
- `factory_master_data`: البيانات الرئيسية ومنها Production Routing/Customer/Edge types حسب الصلاحيات. لكل مرحلة مسار يوجد مفتاح **إرسال واتساب عند الإتمام** بجانب مفتاح مرحلة التخطيط.
- `factory_production_settings`: إعدادات المصنع المقسمة حسب Capabilities. قسم **إعدادات الطباعة** يحفظ `default_cutting_plan_print_mode` (`plain` أو `colored`) كتفضيل معمل لطباعة خطة القص، ويُعدَّل مع `edit_factory_print_identity`. بطاقة جلسة WhatsApp الحية (إنشاء/حالة/QR/إعادة اتصال) تظهر فقط مع `manage_whatsapp_session`. كل موقع يحفظ `whatsapp_session_id` و`whatsapp_session_name` في حقلين مخفيين داخل `Almdina ERP Settings`. اسم الجلسة يُولَّد عشوائياً بحيث لا يطابق أي جلسة موجودة على OpenWA، ثم يُحفظ مع المعرّف. إعادة الاتصال تستخدم هذه الجلسة فقط. مفتاح API لا يُخزَّن في DocType ولا يصل إلى المتصفح. قسم **رسائل واتساب** يُعرض مع إعدادات المعمل ويُعدَّل فقط مع `edit_whatsapp_messages` (نص القياسات لأول إرسال، ونص تعديلات القياسات للإرسال اللاحق، والفاتورة، ورسائل إتمام المراحل المفعّلة على المسار). قسم **Backup & Restore** يظهر إعداداته فقط مع `manage_backups`: جدولة Local وExternal مستقلة، إنشاء محلي يدوي، اختبار SFTP، والاحتفاظ والسجل. أزرار الاستعادة تحتاج `restore_backups` وتقبل عملية Local مكتملة من السجل فقط. الأسرار لا تدخل payload؛ تعاد فقط مؤشرات `*_configured` للمخوّل بإدارة النسخ.
- `factory_plan_archive`: أرشيف الخطط المعتمدة.

- استمارة `Door Cutting Order` / تاب الطلب: شريط الحالة العلوي (`operator_status_strip`) يعرض `User.full_name` في خانة العامل، وقوائم إسناد المرحلة (إرسال للإنتاج / العامل التالي / تغيير العامل) تعرض الاسم فقط. القيمة المخزّنة والأوامر تبقى هوية `User.name` في `current_assignee`.
- قائمة `Door Cutting Order`: بحث Frappe بالاسم/الزبون مع dropdown الحالة (`status` عبر `custom_filter_configs`) بجانب زر فلترة Frappe على الويب والموبايل، يليه مباشرة dropdown «العامل الحالي» (`current_assignee`) ثم dropdown «حالة السعر» (`price_approval_status`: الكل / معتمد / غير معتمد) داخل الحاوية نفسها. الخيارات الفارغة تعرض «كل الحالات» و«كل العمال» و«كل حالات السعر». شارة «حالة السعر» مستقلة عن الحالة التشغيلية وتُرسم من حقل الطلب نفسه دون جلب سجل الاعتماد أو تفاصيل مالية. خيارات الحالة وقيم أعمدة Kanban هي `Draft` وملصقات المراحل الفعّالة حرفيًا من `Production Stage Definition` ثم `Delivered` و`Cancelled`؛ وتُحدّث عند حفظ/تعطيل تعريف مرحلة وعند migrate. خيارات العامل هي العمال المعيّنون حاليًا ضمن طلبات النطاق الذي تسمح صلاحيات Frappe للمستخدم برؤيته؛ يظهر `User.full_name` بينما تبقى قيمة الفلتر هوية `User.name` المخزنة في `current_assignee`. `status` إسقاط مرئي فقط: المرحلة الحالية والمسار المحدد هما مرجع الانتقال، وKanban للعرض ولا يغيّر الحالة. query وdocument scope يبقيان عند Frappe. في وضع عرض جميع الطلبات (`view_all_orders` أو Administrator) يظهر خيار إضافي فقط باسم «الترتيب الافتراضي» داخل Sort Selector: غير المسلَّم حسب `modified` ثم `Delivered` أسفل. خيارات Frappe الأصلية وآلية `set_value`/`onchange` واتجاه `ASC/DESC` تبقى Native بلا override؛ التخصيص الوحيد للـSort هو ترجمة الخيار الاصطناعي «الترتيب الافتراضي» إلى `modified` مع إعادة ترتيب `Delivered` في العرض. حجم صفحة قائمة الطلبات على سطح المكتب يبدأ تلقائيًا بـ500 سجل. بعد إرسال الطلب للإنتاج أو تسليم المرحلة أو تأكيد التسليم من الاستمارة، إذا لم يملك المستخدم `view_shop_floor_history` ولا `view_all_orders` يُعاد إلى هذه القائمة بدل البقاء على استمارة لم يعد مصرّحًا بمشاهدتها. للعامل ذي النطاق المسند بدون `view_shop_floor_history` يخرج العمل المنتهي (`completed` و`delivered` ومرحلة حالية مكتملة بعد آخر مرحلة / `ready_for_delivery`) من استعلام Frappe نفسه فلا يدخل العدد ولا يُرسم ثم يُخفى؛ العرض العام وقائمة التسليم خارج النطاق المسند لا تستخدم هذا القيد.

- ماكينة التشغيل الافتراضية في إعدادات المعمل تُنسخ عند تهيئة إعدادات التشغيل للطلب لأول مرة. في طلبٍ مهيأ، «استعادة إعدادات المعمل» تجلب الماكينة الافتراضية الحالية إلى مسودة إعدادات الطلب، ويثبّتها حفظ الإعدادات.
- التجهيز الأولي للوح يستخدم ماكينة الطلب إذا كان اختيار اللوح فارغًا. «استعادة إعدادات الطلب» على اللوح تطبّق اختيار الطلب المحفوظ، بما في ذلك الاختيار الفارغ. قبول الماكينة على اللوح يتطلب أن تكون مفعّلة وأن يجتاز اللوح فحوص الوضع على سطحها. التحقق من القص المبكر عند الاستعادة يقرأ ترتيب العمليات المستعاد للوح. بعد نجاح الاستعادة تعرض الصفحة إعدادات اللوح وإصداره المحفوظين فورًا.
- إذا سبق قص IN أو محيط اللوح (OUT) عمليات التشغيل الداخلية في الإعدادات المستعادة، تعرض الاستعادة التحذيرات المنطبقة معًا في نافذة «متابعة» و«إلغاء». المتابعة تؤكد التحذيرات المعروضة لهذا اللوح وتعيد المحاولة بالإصدار نفسه. الإلغاء يترك إعدادات اللوح المحفوظة كما هي.

### مساندة/تشخيص

- Go-live workspace.

### Retired / Removed

- `factory_stock_settings`: أزيل Page source؛ بقيت aliases التاريخية fail-closed وبيانات optimizer المشتركة.
- `factory_system_preflight`: أزيل Page source؛ بقي alias التاريخي fail-closed.
- `factory_performance_benchmark`: أزيل Page source؛ بقي alias التاريخي fail-closed، بينما cutting engine واختبارات الأداء المشتركة بقيت.
- `factory_approval_queue`: أزيل Page source وروابطه بعد إثبات أن عدد طلبات `Pending Review` على الموقع الحي يساوي صفرًا؛ بقيت capability constants/grants، وأغلقت API القديمة دون حذف بيانات صلاحيات.
- `Almdina Reports` وتقارير الاستعلام الخمسة (ملخص العمليات، تحليل الطلبات، أداء المراحل، استخدام الألواح، قياسات الدرف): أزيل المصدر ومساحة العمل وقدرتا `view_operational_reports` و`view_financial_reports`. حساب التكلفة والطباعة لم يُمسا.

## 4. أين توجد الحقيقة لكل نوع بيانات؟

### Business formula

Domain. مثال تكلفة أو cut dimension لا يُنسخ في JS.

### Use-case state transition

Application command/use case.

### Persisted document

Frappe DocType + Infrastructure repository/adapter.

### Authorization

Capability catalog + authorization/application policy + Frappe/document scope.

### Visible UI state

يُشتق من permission context وdocument/order state؛ لا يقرر السلطة من نفسه.

## 5. البيانات المالية

صنّف الحقول قبل استخدامها:

- **Operational:** قياسات، حالة، مرحلة، assignee، geometry اللازمة للعمل، ونوع آلة القص التشغيلي على الطلب (`order_cutting_machine`: `CNC` / `مشرحة`) المعروض في تاب بيانات الطلب كتسمية وخياري اختيار في سطر واحد، وفي طباعة جدول القياسات. الإلزام واجهة فقط: الحفظ من النموذج يرفض القيمة الفارغة برسالة خطأ، بينما الخادم يقبل `null`. الطلبات السابقة تُصفَّر إلى `null` عبر patch. هذا الحقل مستقل عن `Cutting Plan.machine_type` الخاص بالمحسّن.
- **Customer-facing sales:** ما يلزم عرض/طباعة مستند الزبون وفق capability.
- **Internal financial:** board/cutting/edge/internal cost breakdown وغيرها من بيانات التكلفة المحمية.
- **Final price approval (order total):** `Door Cutting Order.price_approval_status` (`Unapproved` / `Approved`) حالة مستقلة عن `status` التشغيلي وعن `customer_quote_status` وعن اعتماد خطة القص. يُسمح باعتماد السعر في أي مرحلة إنتاجية عند توفر النطاق و`view_costs` واكتمال/حداثة التسعير؛ الاعتماد لا يغيّر الحالة التشغيلية أو المرحلة أو الإسناد. الرابط المحمي `current_price_approval` يشير إلى سجل `Door Cutting Price Approval`. مبلغ الاعتماد هو `invoice_preview_total_usd` (كارد السعر/مسار فاتورة الزبون)، مع تضمين `customer_quote_total_usd` داخل بصمة الأساس حتى لو اختلفت القيمتان. **Approved لا تقفل التحرير:** صاحب `edit_cost_settings` / `edit_order` يمكنه التعديل وفق القواعد الأصلية؛ حفظ تغيير مؤثر (قياسات، كميات، قشاط، إضافات، أسعار قطع، فضلة، أسعار لوح/قص/فضلة، آلة القص، أساس خطة مرجعية) يُبطل الاعتماد تلقائياً داخل نفس المعاملة عبر `invalidate_order_final_price_approval` / `maybe_invalidate_final_price_approval`. حفظ القيم المطابقة أو الملاحظات غير المالية لا يُبطل. استثناء خوارزمية القص: عند حفظ نتيجة بخوارزمية مختلفة مع بقاء عدد الألواح والأساس المالي، تُحفظ الموافقة (مقارنة تجارية مركزية تتجاهل هوية خطة القص في السجل التاريخي دون إعادة كتابته). المرحلة الثانية: endpoint `approve_order_final_price` مع `price_basis_token`. المرحلة الثالثة: الإبطال المركزي Active→Invalidated مع سبب/وقت/`invalidated_by` دون إعادة اعتماد تلقائي. المرحلة الرابعة: شارة «حالة السعر» وزر الاعتماد في تاب التكلفة؛ عند إبطال تلقائي فعلي يظهر Toast «لقد تم إلغاء اعتماد سعر هذا الطلب» لمن يملك `approve_final_price` أو `cancel_final_price_approval` مرة واحدة لكل generation/طلب. المرحلة الخامسة: فلتر قائمة الطلبات وشارة حالة السعر. `approval_note` اختيارية (حتى 500 حرفاً) تُمرَّر عبر `approve_order_final_price` وتظهر داخل `price_approval` في `get_order_cost_snapshot` للمستخدم المالي فقط؛ محمية عند الإبطال ولا تدخل في بصمة الأساس أو ملاحظات الطلب أو القائمة. أمر الإلغاء اليدوي `cancel_order_final_price_approval` مع `expected_current_price_approval`؛ الـsnapshot يعرض `can_cancel_final_price_approval` و`final_price_cancellation_blocker`. في تاب التكلفة: نافذة تأكيد اعتماد مع ملاحظة اختيارية، عرض الملاحظة تحت بيانات المعتمد، وزر «إلغاء اعتماد السعر» لصاحب `cancel_final_price_approval` مع تأكيد مختصر؛ التحديث عبر Cost Store دون refresh يدوي ودون جعل المستند dirty. الحقول `price_approval_status` / `current_price_approval` مملوكة للخادم؛ الحفظ العادي يعيد مواءمتها من قاعدة البيانات ولا يقبل تزوير العميل.

لا تخلط Internal Financial داخل payload تشغيلية عامة فقط لتسهيل الـfrontend.

### Door add-ons

- اختيار `دبل قشاط` / `دبل كامل الدرفة` / `Liner` / `فرزة ظهر` / `حفر مسكة غطس` هو Customer requirement محفوظ على `Door Cutting Order Detail`.
- نوع الدرفة يبقى Native `select` بالقيم `عادية / خاصة / الزاوية الكسر / زاوية L / درفة بلور` كمالك لحقل `piece_type`. `Glass` يشارك الدرفة العادية المقاس الخارجي والعدد وجهات القشاط. هامش البلور الموحّد يُحفظ في `glass_margin_mm` بالمليمتر ومن دون قيمة افتراضية، والوضع الافتراضي `All Directions` يطبقه على الجهات الأربع. الوضع `Individual Sides` يحفظ أربعة هوامش مستقلة في `glass_margin_top_mm` و`glass_margin_bottom_mm` و`glass_margin_right_mm` و`glass_margin_left_mm`، والفتحة تبدأ من الزاوية العلوية اليسرى بمقدار الهامش الأيسر والعلوي. درفة البلور تقبل اللاينر فقط من عمود الإضافات الحالي، ويرفض الخادم أي إضافة أخرى. اللاينر الذي لا يبقى داخل إطار البلور يُرفض بالرمز `liner_enters_glass_opening`. الخادم يتحقق من الهامش فقط عندما يكون النوع `Glass`؛ الخادم يتحقق منه فقط عندما يكون النوع `Glass`، فيشترط هامشًا موجبًا وفتحة داخلية موجبة العرض والطول بعد تحويل المقاس الخارجي من سم عبر `MM_PER_CM`. تاب الشكل يفتح لدرفة البلور كما يفتح لدرف الزاوية، ويعرض مسودة الهامش بالسنتيمتر ومعاينة الفتحة فور تغيير القيمة دون حفظ على الخادم. عند الاعتماد تُحوَّل قيمة السنتيمتر مرة واحدة إلى `glass_margin_mm` بالمليمتر. «اعتماد الشكل» يكتب `glass_margin_mm` على صف الدرفة في النموذج المحلي ويحدّث ملخص الشكل في الجدول، والإغلاق قبل الاعتماد يترك القيمة المعتمدة كما هي. حفظ الطلب يبقى زر الحفظ الحالي. الهامش يُقاس من المقاس الخارجي المدخل، ومقاس القص قد يختلف بعده بسبب القشاط. عند استيراد DXF تكون مسافة الفتحة عن محيط القص مساوية للهامش بعد خصم قشاط ذلك الضلع، وتُحفظ الفتحة في `geometry.holes`. الهامش المخزن لا يدخل بصمة الخطة إلا عندما يكون النوع `Glass`. جدول القياسات يعرض عمودًا واحدًا بعنوان «الإضافات» قبل الملاحظات مباشرة: الزر يظهر كلمة الإضافات عند عدم وجود إضافة، أو أسماء الإضافات المفعّلة، ومع `+N` عند ازدحام الأسماء. الزر يفتح نافذة واحدة لإدارة إضافات تلك الدرفة. اختيار التبويب لا يفعّل الإضافة، والتعديل يبقى مسودة حتى «تطبيق» أو يُلغى مع «إلغاء». الحفظ والإزالة يستخدمان مسار الحفظ الحالي، وأسماء العمود تتحدث بعد نجاح الحفظ فقط. المعاينة تعيد استخدام رسم الدرفة الحالي وتُظهر القشاطات والإضافات المفعّلة معًا. اختيار `دبل قشاط` أو `دبل كامل الدرفة` يلغي الآخر عند التطبيق، ويعيد الخادم التحقق من هذا القيد. `AlmdinaTablePerformanceUX` يبقى مالك تغيير النوع في مكانه.
- أسعار الوحدة والإجماليات حقول مالية محمية وتُحفظ كلقطة تاريخية على السطر، بينما الإجمالي التجاري يُعرض في Cost/فاتورة الزبون.
- `Almdina ERP Settings` هو مصدر أسعار المصنع للطلبات/الإضافات الجديدة؛ تعديل السعر لا يعيد تسعير اختيار محفوظ سابقًا.
- أسعار المصنع الحالية في قسم إضافات الدرف: دبل قشاط، أجرة دبل كامل الدرفة (`default_extra_full_door_double_unit_price_usd` لكل درفة أصلية)، Liner، فرزة ظهر (`default_extra_back_groove_unit_price_usd`)، وتفريغ المسكة المخفية.
- حفظ قسم واحد من `factory_production_settings` يكتب الحقول المرسلة فقط؛ الحقول الإلزامية لأقسام أخرى (مثل هوية الطباعة) لا تمنع حفظ أسعار الإضافات أو التكلفة.
- `qty` على السطر تبقى كمية الزبون الأصلية. عند اختيار دبل كامل الدرفة تصبح كمية القص المادية `qty × 2` في المحسّن وقائمة القص ومتطلبات التصنيع، بينما بند الأجرة يبقى `السعر الملتقط × الكمية الأصلية`. أمتار القشاط لا تُضاعف.
- تسعير `Special` أو درف الزوايا يبقى قائمًا، وتُضاف إليه أسعار الإضافات المختارة كسطور مستقلة مع الحفاظ على snapshots التاريخية.

### جدول القياسات للزبون

طباعة المتصفح عبر `AlmdinaOrderDocumentPrint.printMeasurements` (رأس المصنع، الزبون/الهاتف، اللوح، لون القشاط، آلة القص، عدد الدرف، الجدول مع القشاط المخصص وإضافات الدرف والرسوم). إرسال واتساب يبني **نفس مستند القياسات** على الخادم (`measurements_print_html`) ثم يحوّله إلى PDF عبر Chromium؛ لا يُستخدم Print Format `Door Cutting Measurements` ولا HTML مرسل من المتصفح. لا تُدخل فاتورة أو تكاليف في هذا المستند. النص يُرفق مع ملف PDF في رسالة واحدة (حد 1024 حرفًا) ويُضبط من إعدادات المعمل في قسم رسائل واتساب: رسالة القياسات لأول إرسال، ورسالة تعديلات القياسات للإرسال اللاحق.

في استمارة `Door Cutting Order` المسودة يظهر زر رأس (`dco-whatsapp-send-measurements`) بجانب أزرار الصفحة عندما يكون التعديل ممكناً والمستخدم يملك `print_measurements`. النص `إرسال القياسات عبر واتساب` لأول إرسال في جلسة الإنشاء، و`إرسال تعديلات القياسات عبر واتساب` بعد حفظ لاحق. الضغط يفتح نفس سؤال التأكيد المستخدم بعد الحفظ؛ لا يُرسل دون موافقة. الزر ليس في شريط جدول القياسات.

### فاتورة الزبون عبر واتساب

من تاب التكلفة، بجانب `طباعة فاتورة الزبون`، يظهر `إرسال الفاتورة عبر واتساب` (`dco-whatsapp-send-invoice`) للمستخدم الذي يملك `print_customer_invoice` على طلب محفوظ. الضغط يفتح سؤال تأكيد ثم يرسل في رسالة واحدة ملف PDF المطابق لطباعة فاتورة الزبون (جدول القياسات + تفاصيل عرض السعر المعتمدة) مع النص المضبوط من إعدادات المعمل (قسم رسائل واتساب). HTML يُبنى على الخادم من الحمولة المالية المصرّح بها؛ لا يُرسل HTML من المتصفح ولا بيانات التكلفة الداخلية. `{order_name}` في القالب يُستبدل برقم الطلب.

### رسالة إتمام المرحلة عبر واتساب

مفتاح `notify_whatsapp_on_complete` على مرحلة المسار. بعد نجاح Handoff تُرسل رسالة نصية فقط (بدون PDF) من قالب قسم رسائل واتساب الخاص بتلك المرحلة. `{order_name}` و`{stage_label}` يُستبدلان. فشل الإرسال لا يمنع إتمام المرحلة.

## 6. Snapshots

Snapshot ليس cache عشوائيًا. له معنى تاريخي/تشغيلي:

- Approved plan snapshot يمثل خطة معتمدة.
- يجب Sanitization للحقول غير التابعة للـcontract.
- تغيير schema للsnapshot يحتاج backward compatibility أو migration مدروس.
- لا تعدّل snapshot تاريخية لمجرد أن formula الحالية تغيرت ما لم يكن هناك قرار migration واضح.

## 7. Audit data

DocTypes مثل Permission/User/Master Data audits موجودة لتتبع تغييرات حساسة. لا تستبدلها بـ`frappe.db.set_value` مبعثر يتجاوز service/audit contract.

## 8. Historical/inactive data

`Board Remnant` وInventory-related modules قد توجد لحماية installations قديمة. قاعدة المنتج الحالية: **لا active UI/workflow/costing جديد يعتمد عليها**.

## 9. عند البحث عن سبب Bug

ابدأ من نوع العرض:

- بيانات طلب خاطئة بعد التنقل: افحص lifecycle/cache/query/UI binding، لا optimizer أولًا.
- زر لا يظهر: افحص permission context + document state + client refresh، لا تضف Role exception.
- عامل يرى طلبًا أجنبيًا: افحص query repository + document scope + assignment.
- Cost ظهر لغير المالي: افحص serializer/snapshot/API وpermlevel.
- DXF لا يطابق الطلب: افحص geometry/units/matching، لا renderer فقط.

## 10. Frontend Estate Retirement Closure

أُغلق التدقيق النهائي بعد دمج PR #287 وإثبات runtime على
`almadina-2.horizontechco.com` أن عدد `Door Cutting Order` بالحالة
`Pending Review` يساوي **0**. هذا الدليل يخص إزالة Approval Queue فقط؛ لم تُحذف
capability constants أو grants المخزنة.

### 10.1 Caller matrix النهائي

| Surface | Caller / navigation result | Backend compatibility | القرار |
|---|---|---|---|
| `factory_stock_settings` | لا Page source أو navigation/workspace/shell caller. | aliases التاريخية إلى `retired_product_endpoint`. | **Retired / Removed** |
| `factory_system_preflight` | لا Page source أو navigation/workspace/shell caller. | alias التاريخي إلى `retired_product_endpoint`. | **Retired / Removed** |
| `factory_performance_benchmark` | لا Page source أو navigation/workspace/shell caller. | alias التاريخي إلى `retired_product_endpoint`؛ cutting engine واختبارات الأداء المشتركة باقية. | **Retired / Removed** |
| `factory_approval_queue` | أزيل Page source وروابط Control Center/Go-Live وshared-shell وsurface/workspace mappings. | أسماء `approval_queue_service` و`order_review_service.reject_order` باقية للتوافق لكنها تفشل عبر `reject_retired_approval_workflow` قبل أي قراءة أو كتابة. submit/approve القديمة تبقى محكومة بسياسة lifecycle التي ترفض الفعل دائمًا. | **Retired / Removed** |
| `factory_plan_archive` | Page source وروابط Control Center/Go-Live وshared-shell وsurface mappings باقية. | `archive_service` نشطة ومحمية بـ`ARCHIVE_APPROVED_PLAN` وdocument scope. | **KEEP** |

البحث النهائي شمل `factory-approval-queue` و`approval_queue_service` و
`approve_order_safely` و`reject_order_safely` و`get_pending_review_orders` و
`APPROVE_ORDER` و`REJECT_ORDER` و`Pending Review`. البقايا المقصودة ليست caller لصفحة:
capabilities/grants محفوظة، والحالات التاريخية المشتركة مع editability/revision/dispatch
بقيت، وأسماء API القديمة أصبحت fail-closed. لم يتغير DCO أو production workflow.

### 10.2 Endpoint retirement policy

| Boundary | الحالة الحالية |
|---|---|
| stock settings + preflight + benchmark historical method names | تبقى aliases fail-closed إلى `retired_product_endpoint`. |
| `approval_queue_service` + `order_review_service.reject_order` | تبقى الأسماء العامة للتوافق فقط؛ كل استدعاء يفشل قبل DB عبر `reject_retired_approval_workflow`. |
| submit/approve compatibility routes | تبقى الأسماء وcapabilities؛ `lifecycle_permissions.py` يرفض `SUBMIT_FOR_REVIEW` و`APPROVE` دائمًا، لذلك لا تعيد API القديمة تشغيل المسار. |
| `archive_service` | active؛ لم يتغير. |

### 10.3 Frappe v16 Page-record removal

الصفحات المحذوفة Standard Pages. في Frappe v16 ينفذ `bench migrate`:

1. `sync_all()` لمصادر Standard Page الموجودة.
2. `post_schema_updates()` ثم `remove_orphan_entities()`.
3. حذف Page records القياسية التي لم يعد لها JSON مصدر.

لا يوجد `delete_doc` patch مخصص. اختبار التكامل يثبت fresh absence، ثم يزرع سجلات
Standard Page تاريخية للصفحات المتقاعدة، ويشغل migrate مرتين مع فحص الغياب بعد كل
مرة. `factory_plan_archive` تبقى مطلوبة في schema/navigation tests.
