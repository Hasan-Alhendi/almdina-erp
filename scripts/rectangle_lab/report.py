"""Build offline Arabic reports from audited JSON and verified run checkpoints."""

from argparse import ArgumentParser
from collections import Counter, defaultdict
from decimal import Decimal
from math import ceil
from zipfile import ZipFile
import csv
from html import escape
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

from .analysis import compare
from .evidence import root_cause_entries
from .ranking import CRITERIA, decimal_price, evaluate
from .reference import read_cases
from .run import checked, envelope, outside_repo, read_checkpoint, store_once

STYLE = """
*{box-sizing:border-box}body{margin:0;background:#f2f5f7;color:#152c38;font:16px/1.65 system-ui,sans-serif}
main{max-width:1450px;margin:auto;padding:clamp(16px,4vw,48px)}
header{padding:clamp(22px,5vw,56px);background:#173848;color:#fff;border-radius:20px;margin-bottom:24px}
header a{color:#c6f4e3}h1{font-size:clamp(1.7rem,4vw,3rem);margin:.1em 0;line-height:1.2}
h2,h3,p{margin:.5em 0}a{color:#005d50}a:focus-visible,input:focus-visible,select:focus-visible,button:focus-visible{outline:3px solid #de843d;outline-offset:3px}
.cards,.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px}
.card,section,figure{border:1px solid #d5e0e5;background:white;border-radius:14px;padding:18px;margin:12px 0}
.card strong{display:block;color:#126957;font-size:1.65rem;line-height:1.1} .scroll{overflow:auto}
table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:start;padding:9px 14px;border-bottom:1px solid #dbe5e8}
th{background:#e8f1f0}tbody tr:hover{background:#f2f9f7}button{background:none;border:0;color:inherit;font:inherit;font-weight:700;cursor:pointer}
input,select{font:inherit;border:1px solid #aebfc9;border-radius:8px;padding:7px 10px;margin:6px;max-width:100%}
.badge{font-weight:700}.win{color:#117358}.loss{color:#9e3f2a}.tie{color:#2c6184}
svg{display:block;width:100%;height:auto;max-height:300px}figure{min-width:0}figcaption{text-align:center}
pre{white-space:pre-wrap;overflow-wrap:anywhere;direction:ltr;text-align:left;background:#f1f5f6;padding:14px;border-radius:8px}
summary{cursor:pointer;font-weight:700}li{margin-block:5px}
"""
STATUS = dict(win="فوز", tie="تعادل", loss="خسارة", valid="صالح", invalid="هندسة غير صالحة",
              error="خطأ", timeout="تجاوز المهلة", missing="بانتظار التشغيل")
STATUS[None] = "بانتظار التشغيل"
RANK_WINNER = dict(cutting="Cutting", masar="MASAR", tie="تعادل", unknown="غير محسوم")
RANK_LABEL = {key: label for key, label, _ in CRITERIA}


def page(title, subtitle, content, nav="", script=""):
    return ('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            f'<title>{escape(title)}</title><style>{STYLE}</style><main><header>{nav}'
            f'<h1>{escape(title)}</h1><p>{escape(subtitle)}</p></header>{content}</main>{script}</html>')


def record(root, mode, order, repeat, build, input_hash):
    path = root / mode / f"{order}-{repeat}.json"
    identity = dict(build, order=order, trace=mode == "on", repeat=repeat, input=input_hash)
    return read_checkpoint(path, identity) if path.is_file() else None


def txt(value):
    return escape(str(value if value is not None else "—"))


def details(title, data):
    return f"<details><summary>{escape(title)}</summary><pre>{escape(json.dumps(data, ensure_ascii=False, indent=2))}</pre></details>"


def board_figure(sheet, dimensions, n, label, metrics=None):
    if sheet is None:
        return f'<figure><figcaption>{label} · لا يوجد لوح مقابل</figcaption></figure>'
    length, width = dimensions
    pieces = "".join(
        f'<rect x="{p["x"]}" y="{p["y"]}" width="{p["length"]}" height="{p["width"]}" '
        f'fill="hsl({sum(ord(c)*i for i,c in enumerate(p["label"],1)) * 29 % 360} 45% 72%)" '
        f'stroke="#203a47" stroke-width="1" vector-effect="non-scaling-stroke"><title>'
        f'{txt(p["label"])} · {p["copy"]} · {p["length"]/1000:g} × {p["width"]/1000:g} cm'
        f' · {"مدوّرة" if p["rotated"] else "اتجاه أصلي"}</title></rect>'
        for p in sheet)
    reusable = (metrics or {}).get("reusable_candidate")
    if reusable:
        pieces += (f'<rect x="{reusable["x"]}" y="{reusable["y"]}" width="{reusable["length"]}" '
                   f'height="{reusable["width"]}" fill="#b9ebd0" fill-opacity="0.35" stroke="#097558" '
                   'stroke-dasharray="4 3" stroke-width="1" vector-effect="non-scaling-stroke">'
                   '<title>فضلة مؤهلة للفصل وفق العقد الهندسي</title></rect>')
    legend = " · ".join(f'{escape(p["label"])}.{p["copy"]} {p["length"]/1000:g}×{p["width"]/1000:g}'
                        for p in sheet)
    utilization = f' · {metrics["usable_utilization"]:.1%}' if metrics else ""
    return (f'<figure><svg role="img" aria-label="{label} {n}" viewBox="0 0 {length} {width}">'
            f'<rect width="{length}" height="{width}" fill="#f3f8f6"/>'
            f'<rect x="300" y="300" width="{length-600}" height="{width-600}" fill="none" stroke="#718997" '
            f'stroke-width="1" vector-effect="non-scaling-stroke"/>{pieces}</svg>'
            f'<figcaption>{label} · {n}{utilization}<br><bdi>{legend}</bdi></figcaption></figure>')


def ranking_html(order):
    rank = order["ranking"]

    def metric(row, field):
        value = row[field]
        if value is None:
            return "—"
        if row["key"] == "reusable_area":
            return f"{value / 10_000_000_000:.4f} م²"
        if row["key"] == "centerline_length":
            return f"{value / 100:.2f} مم"
        if row["key"] == "continuity":
            return f"{value[0]} / {value[1]} / {-value[2] / 100:.2f}"
        if row["key"] == "remnant_distribution":
            return f"{len(value)} فضلات مؤهلة"
        return txt(value) if row["key"] != "geometry" else ("صالح" if value == 0 else "غير صالح")

    rows = "".join(f'<tr><th scope="row">{txt(c["label"])}</th><td>{metric(c, "cutting")}</td>'
                   f'<td>{metric(c, "masar")}</td><td>{RANK_WINNER[c["winner"]]}</td></tr>'
                   for c in rank["criteria"])
    decision = RANK_LABEL.get(rank["deciding_criterion"], "المعايير المتاحة متكافئة")
    decisive = "معيار ينتظر الدليل" if rank["winner"] == "unknown" else "المعيار الحاسم"
    price = rank["economics"]
    economy = (f'<p>فرق تكلفة الألواح الموفّرة <bdi>{txt(price["saved"])} {txt(price["currency"])}</bdi></p>'
               if price else "")
    return (f'<section><h2>المفاضلة الهرمية</h2><p>{RANK_WINNER[rank["winner"]]} · {decisive} · {decision}</p>'
            f'<div class="scroll"><table><thead><tr><th>المعيار</th><th>Cutting</th><th>MASAR</th>'
            f'<th>الفائز</th></tr></thead><tbody>{rows}</tbody></table></div>{economy}'
            '<p>شبكة هندسية محسوبة من إزاحة المحيط بمقدار نصف عرض الريشة. قابلية الفصل تخص هذا النموذج.'
            ' تتطلب مدة التشغيل الفعلية نموذج حركة وأوامر ماكينة مثبتة.</p>'
            + details("شهادات الفصل وأبعاد الفضلات", {
                "Cutting": rank["cutting_evidence"], "MASAR": rank["masar_evidence"]})
            + details("زمن المحرك وتكلفة الألواح", {"time": rank["timing"], "economics": price})
            + "</section>")


def experiments_html(experiments):
    if not experiments:
        return ""
    rows = []
    statuses = dict(STATUS, no_solution_reported="لم يُرجع حلاً", proven_ineligible="أقل من الحد المثبت",
                    seed_rejected="رفض خطة البداية", ineligible="خارج شروط التجربة",
                    no_replay_candidate="لا يوجد مرشح صالح مسجّل")
    for e in experiments:
        seconds = f'{e["seconds"]:.3f}' if e["seconds"] is not None else "—"
        memory = f'{e["peak_rss_kib"]/1024:.1f}' if e["peak_rss_kib"] is not None else "—"
        origin = "مرشح MASAR" if e["arm"] == "raw_candidate_replay" else "بمرجع" if e["reference_assisted"] else "مستقل"
        rows.append(f'<tr><td><bdi>{txt(e["arm"])}</bdi></td><td>{origin}</td>'
                    f'<td>{e["repeat"]+1}</td><td>{txt(e["budget_seconds"])}</td><td>{txt(e["timeout_seconds"])}</td>'
                    f'<td>{txt(statuses.get(e["status"], e["status"]))}</td><td>{txt(e["boards"])}</td>'
                    f'<td>{seconds}</td><td>{memory}</td></tr>')
    return ('<h3>التجارب البحثية المنفصلة</h3><div class="scroll"><table><thead><tr>'
            '<th>التجربة</th><th>المصدر</th><th>التكرار</th><th>الميزانية (ث)</th><th>مهلة العملية (ث)</th><th>الحالة</th>'
            '<th>الألواح</th><th>الزمن (ث)</th><th>الذاكرة (MiB)</th></tr></thead>'
            f'<tbody>{"".join(rows)}</tbody></table></div>' + details("أدلة ومقاييس التجارب", experiments))


def order_html(order, trace_link):
    ref = order["cutting"]
    off = order["masar"]
    selected = off["selected"] if off and off["status"] == "valid" else None
    left = ref["sheets"]
    right = selected["sheets"] if selected else []
    matches = order["matches"] or [dict(cutting=i+1, masar=None) for i in range(len(left))]
    boards = []
    for matching in matches:
        i, j = matching["cutting"], matching["masar"]
        boards.append('<div class="pair">'
                      + board_figure(left[i-1] if i else None, order["boards"], i, "Cutting",
                                     ref["metrics"]["sheets"][i-1] if i else None)
                      + board_figure(right[j-1] if j else None, order["boards"], j, "MASAR",
                                     selected["metrics"]["sheets"][j-1] if j else None) + "</div>")
    alternatives = []
    compared = {alt["number"]: alt for alt in order["alternative_ranking"]}
    alternatives_labels = dict(identical="الهندسة المختارة", alternative="يتفوق بحثياً",
                               selected="الخطة المختارة تتفوق بحثياً", tie="تكافؤ بحثي", unknown="غير محسوم")
    for index, candidate in enumerate(off.get("candidates", []) if off else [], 1):
        plots = "".join(board_figure(sheet, order["boards"], n, "MASAR")
                        for n, sheet in enumerate(candidate["sheets"], 1))
        outcome = alternatives_labels.get(compared.get(index, {}).get("winner"), "")
        alternatives.append(f'<details><summary>البديل {index} · {len(candidate["sheets"])} ألواح · {outcome}</summary>'
                            f'<div class="cards">{plots}</div></details>')
    witness = order["witness"]
    proven = ""
    if witness:
        plots = "".join(board_figure(sheet, order["boards"], n, "شاهد مستقل")
                        for n, sheet in enumerate(witness["sheets"], 1))
        proven = f'<details><summary>الشاهد الهندسي المستقل · {witness["boards"]} ألواح</summary><div class="cards">{plots}</div></details>'
    evidence_labels = dict(proven_impossible_below_bound="استحالة رياضية تحت الحد الأدنى",
                           validated_cutting_witness="خطة Cutting صالحة تستخدم ألواحاً أقل",
                           validated_independent_witness="شاهد مستقل صالح يستخدم ألواحاً أقل",
                           observed_candidate_diagnostic_only="مرشح صالح في تشغيل التتبع",
                           cause_unresolved="السبب غير محسوم · يلزم اختبار سببي")
    findings = "".join(f'<li>{evidence_labels[e["kind"]]} {txt(e.get("boards")) if "boards" in e else ""}</li>'
                       for e in order["evidence"])
    diagnostic = ""
    if trace_link:
        diagnostic = f'<p><a href="{trace_link}">فتح Search Report</a></p>'
    if order["agreement"]:
        a = order["agreement"]
        equals = "متطابقة هندسياً" if a["geometry"] else "مختلفة هندسياً"
        diagnostic += f'<p>نتيجتا Trace OFF وTrace ON {equals}. زمن القياس يشمل استدعاء Application كاملاً.</p>'
    if order["trace_integrity"] and not order["trace_integrity"]["valid"]:
        diagnostic += details("إخفاق التحقق من سجل التتبع", order["trace_integrity"])
    if order["stages"]:
        stages = order["stages"]
        diagnostic += f'<p>تغطية التتبع <bdi>{txt(stages["coverage"]["status"])}</bdi></p>'
        diagnostic += details("تسلسل المراحل ومؤشرات الزمن", {k: stages[k] for k in (
            "milestones", "gallery_changes", "spans", "decisive_criteria", "candidate_decisions", "stop_reasons")})
    subtitle = (f'Cutting {order["cutting_boards"]} · MASAR {txt(order["masar_boards"])}'
                f' · الحد الأدنى {order["lower_bound"]["boards"]} · {STATUS[order["outcome"] or (off["status"] if off else None)]}')
    off_error = details("سجل الإخفاق", {k: off.get(k) for k in ("status", "error", "timeout_seconds", "selected")}
                        ) if off and off["status"] != "valid" else ""
    links = f'<a href="../index.html">المختبر</a> · <a href="{order["order"]}.json">JSON</a>'
    content = (ranking_html(order) + f'<h2>مطابقة الألواح</h2>{"".join(boards)}'
               f'{details("توزيع الدرف واختلاف الاتجاهات", order["matches"])}<section><h2>الأدلة والبدائل</h2>'
               f'<ul>{findings}</ul>{proven}{"".join(alternatives)}{off_error}'
               f'{experiments_html(order["experiments"])}'
               f'{details("مصفوفة الأسباب والأدلة", order["root_cause_matrix"])}</section>'
               f'<section><h2>التتبّع</h2>{diagnostic or "لا يوجد تسجيل لهذه المحاولة"}'
               f'</section>')
    return page(order["order"], subtitle, content, links)


def dashboard(summary, rows):
    def card(label, value):
        return f'<article class="card"><strong>{txt(value)}</strong>{txt(label)}</article>'

    counts = summary["counts"]
    cards = "".join(card(label, value) for label, value in (
        ("طلبات لها خطة MASAR صالحة", f'{summary["valid"]} / {len(rows)}'),
        ("فوز · تعادل · خسارة", f'{counts.get("win",0)} · {counts.get("tie",0)} · {counts.get("loss",0)}'),
        ("الألواح للطلبات المقارنة · MASAR / Cutting", f'{summary["masar_boards"]} / {summary["matched_cutting_boards"]}'),
        ("ألواح موفّرة · ألواح إضافية", f'{summary["saved"]} · {summary["extra"]}'),
        ("الاستغلال الإجمالي الموزون · MASAR / Cutting", " / ".join(
            f'{summary["utilization"][engine]["gross"]:.2%}' if summary["utilization"][engine]["gross"] is not None
            else "—" for engine in ("masar", "cutting"))),
        ("مثالية مثبتة · الفجوة المجمّعة", f'{summary["optimal"]} · {summary["gap"]}'),
        ("زمن البحث الوسيط (ث) · الذاكرة الوسيطة (MiB)",
         f'{summary["median_seconds"]:.2f} · {summary["median_rss_kib"]/1024:.1f}')))
    rows_html = "".join(
        f'<tr data-status="{txt(row["status"])}"><td><a href="orders/{row["order"]}.html"><bdi>{txt(row["order"])}</bdi></a></td>'
        f'<td class="badge {txt(row["status"])}">{STATUS[row["status"]]}</td>'
        + "".join(f'<td data-sort="{txt(row.get(key))}">{txt(row.get(key))}</td>' for key in
                  ("cutting", "masar", "delta", "bound", "seconds", "rss_mib", "coverage"))
        + f'<td>{RANK_WINNER[row["rank_winner"]]}</td><td>{txt(RANK_LABEL.get(row["rank_decisive"]))}</td>'
        + "</tr>" for row in rows)
    columns = ["الطلب", "النتيجة", "Cutting", "MASAR", "الفرق", "الحد الأدنى", "الزمن (ث)", "الذاكرة (MiB)", "التتبّع", "الفائز بحثياً", "المعيار الحاسم أو الناقص"]
    headers = "".join(f'<th scope="col"><button data-col="{i}">{label}</button></th>'
                      for i, label in enumerate(columns))
    options = "".join(f'<option value="{code}">{label}</option>' for code, label in STATUS.items() if code)
    script = """<script>
const body = document.querySelector("tbody");
function filter(){
  const q=document.querySelector("#query").value.trim();
  const status=document.querySelector("#status").value;
  for(const row of body.rows) row.hidden=!row.cells[0].textContent.includes(q)||(status&&row.dataset.status!==status);
}
document.querySelector("#query").addEventListener("input",filter);
document.querySelector("#status").addEventListener("change",filter);
let column=-1, ascending=true;
for(const button of document.querySelectorAll("th button")) button.addEventListener("click",()=>{
  const col=Number(button.dataset.col);
  ascending=column===col?!ascending:true; column=col;
  for(const th of document.querySelectorAll("th")) th.removeAttribute("aria-sort");
  button.parentElement.setAttribute("aria-sort",ascending?"ascending":"descending");
  const val=(row)=>row.cells[col].dataset.sort??row.cells[col].textContent;
  function compare(a,b) {
    const x=val(a), y=val(b);
    if (x==="—" || y==="—") return Number(x==="—")-Number(y==="—");
    const numeric=col>=2&&col<=7;
    return (ascending?1:-1)*(numeric?Number(x)-Number(y):x.localeCompare(y,undefined,{numeric:true}));
  }
  [...body.rows].sort(compare)
    .forEach(row=>body.append(row));
});
</script>"""
    stage_rows = "".join(
        f'<tr><td><bdi>{txt(name)}</bdi></td><td>{item["orders"]}</td><td>{item["calls"]}</td>'
        f'<td>{item["seconds"]:.3f}</td><td>{item["verified_outputs"]} / {item["candidate_outputs"]}</td>'
        f'<td>{item["final_pose_outputs"]}</td><td>{item["linked_ancestor_outputs"]}</td>'
        f'<td>{item["observed_board_gains"]}</td></tr>'
        for name, item in sorted(summary["stages"].items(), key=lambda pair: -pair[1]["seconds"]))
    stage_table = ('<div class="scroll"><table><thead><tr><th>المرحلة</th><th>الطلبات</th>'
                   '<th>الاستدعاءات</th><th>زمن شامل (ث)</th><th>مرشحون صالحون / مرصودون</th>'
                   '<th>هندسة ظهرت في المعرض النهائي</th><th>أسلاف مرشح نهائي</th><th>تحسن مرصود في الألواح</th>'
                   f'</tr></thead><tbody>{stage_rows}</tbody></table></div>')
    content = (f'<div class="cards">{cards}</div><section><h2>الطلبات</h2>'
               f'<label>رقم الطلب <input id="query" type="search"></label>'
               f'<label>النتيجة <select id="status"><option value="">الكل</option>{options}</select></label>'
               f'<div class="scroll"><table><thead><tr>{headers}</tr></thead><tbody>{rows_html}</tbody></table></div>'
               f'</section><section><h2>أثر مراحل البحث</h2>{stage_table}'
               f'{details("توزيع النتائج وحالة اكتمال التشغيل", summary["counts"])}'
               f'{details("الفائز والمعيار الحاسم وفق الترتيب الهرمي", {"winners": summary["ranking_winners"], "decisive": summary["decisive_criteria"]})}'
               f'{details("قابلية التوسع وثبات التكرار", summary["scaling"])}'
               f'{details("التوفير الاقتصادي للألواح", summary["economics"])}'
               f'{details("تغطية التجارب بحسب الميزانية والاستراتيجية", summary["experimental_coverage"])}</section>')
    return page("مختبر تحسين القص", "MASAR_RECTANGLE_V1 · النتائج المقارنة تعتمد تشغيل Trace OFF",
                content, '<a href="summary.json">JSON</a> · <a href="orders.csv">CSV</a> · <a href="root-causes.json">مصفوفة الأسباب</a>', script)


def engineering_report(summary, orders):
    reference = summary["reference"]
    total = len(orders)
    complete_off = sum(r["masar"] is not None for r in orders)
    complete_on = sum(r["diagnostic"] for r in orders)
    paired = [r for r in orders if r["agreement"] is not None]
    coverage = Counter(r["stages"]["coverage"]["status"] for r in orders if r["stages"])
    confirmed = sorted(r["order"] for r in orders if any(e["category"] == "feasible_reduction"
                                                        for e in r["root_cause_matrix"]))
    seeded = sorted(r["order"] for r in orders if any(e["category"] == "starting_plan_sensitivity"
                                                     for e in r["root_cause_matrix"]))
    counts = summary["counts"]
    rank = summary["ranking_winners"]
    lines = [
        "# التقرير الهندسي لمختبر القص",
        "",
        f'لقطة القياس الحالي تشمل {total} طلباً. حُفظت نتيجة Trace OFF لـ{complete_off} منها '
        f'ونتيجة Trace ON لـ{complete_on} منها. صلحت هندسياً {summary["valid"]} نتيجة مستقلة.',
        "",
        "## تدقيق المرجع",
        "",
        f'- {reference["orders"]} طلباً و{reference["pieces"]:,} درفة و{reference["boards"]:,} لوحاً. '
        f'الاستغلال الإجمالي الموزون {reference["weighted_utilization"]:.4%}.',
        f'- مجموع الحدود الدنيا {reference["lower_bounds"]:,}. ثبتت مثالية عدد الألواح لـ'
        f'{reference["proven_optimal"]} طلب Cutting، وبقي {reference["unresolved"]} طلباً مفتوحاً.',
        "",
        "## نتائج المقارنة",
        "",
        f'- حسب الألواح، {counts.get("win", 0)} فوز و{counts.get("tie", 0)} تعادل و{counts.get("loss", 0)} خسارة. '
        f'استخدم MASAR {summary["masar_boards"]:,} لوحاً، واستخدم Cutting {summary["matched_cutting_boards"]:,} '
        'لوحاً في الطلبات نفسها.',
        f'- وفق الترتيب الهرمي، فاز MASAR في {rank.get("masar", 0)} وفاز Cutting في {rank.get("cutting", 0)}. '
        f'النتيجة غير محسومة في {rank.get("unknown", 0)} طلباً.',
        f'- في {len(paired)} زوج Trace ON وOFF صالح، تطابق العدد في '
        f'{sum(r["agreement"]["boards"] for r in paired)} وتطابقت الهندسة في '
        f'{sum(r["agreement"]["geometry"] for r in paired)}. تغطية التتبع '
        + (", ".join(f"{key} {n}" for key, n in sorted(coverage.items())) or "بانتظار التسجيل") + ".",
        f'- الطلبات ذات شاهد صالح أقل ألواحاً {", ".join(confirmed) or "لا يوجد في هذه اللقطة"}.',
        f'- الطلبات التي تحسنت في تجارب البداية المرجعية {", ".join(seeded) or "لا يوجد في هذه اللقطة"}.',
        "",
        "التموضع والقياسات من بيانات تحقق مستقلة. زمن Cutting المؤرشف وزمن MASAR المحلي يختلفان في نطاق القياس.",
        "طول شبكة مركز الريشة واستمراريتها مؤشرات هندسية. تحتاج مدة التشغيل الفعلية إلى نموذج حركة وتشغيل.",
        "",
        "## الأولويات الهندسية",
        "",
        "1. راجع الطلبات ذات الشاهد الهندسي الصالح وتحقق من ظهور نتيجة مماثلة في كل مرحلة وفي المعرض النهائي.",
        "2. اختبر بذوراً مولَّدة من المدخلات فقط تحت ميزانية متساوية، وقارنها بالمحرك الحالي في مجموعة التطوير.",
        "3. قيّم أثر تغيير الترقية والسعة والوقت على كل طلب، ثم ثبّت السياسة قبل Validation وHoldout.",
        "4. اختبر حدود قابلية الفصل ومسار الماكينة على بيانات تشغيل مستقلة قبل تقدير كلفة CNC أو زمنه.",
        "",
        "أدلة الأوامر والبيانات التفصيلية متاحة في [لوحة المختبر](index.html) و"
        "[مصفوفة الأسباب](root-causes.json) و[الملخص](summary.json) و[CSV](orders.csv).",
    ]
    return "\n".join(lines) + "\n"


def load_prices(args):
    if args.price_table:
        data = json.loads(args.price_table.read_bytes(), parse_float=Decimal)
        currency, default, by_size = data["currency"], data.get("default"), data.get("by_dimensions_cm", {})
    else:
        currency, default, by_size = args.currency, args.board_price, {}
    prices = {size: decimal_price(str(value)) for size, value in by_size.items()}
    if default is not None:
        prices["default"] = decimal_price(str(default))
    if prices and not currency:
        raise ValueError("specify the board price currency")
    return prices, currency


def timing_rows(archive):
    with ZipFile(archive) as source:
        rows = csv.DictReader(source.read("Audit/per_order.csv").decode("utf-8-sig").splitlines())
        return {r["order"]: float(r["seconds_to_ready"]) for r in rows}


def percentile(values, fraction):
    ordered = sorted(values)
    return ordered[max(0, ceil(len(ordered)*fraction)-1)] if ordered else None


def scaling_rows(rows):
    buckets = defaultdict(list)
    for row in rows:
        for field, borders in (("pieces", (10, 40, 100)), ("families", (3, 10, 25))):
            n = row[field]
            starts = (1, *(boundary+1 for boundary in borders[:-1]))
            bucket = next((f"{lower}–{upper}" for lower, upper in zip(starts, borders) if n <= upper),
                          f">{borders[-1]}")
            buckets[f"{field}/{bucket}"].append(row)
    result = {}
    for key, group in sorted(buckets.items()):
        valid = [r for r in group if r["delta"] is not None]
        times = [r["seconds"] for r in valid]
        memory = [r["rss_mib"] for r in valid]
        result[key] = dict(orders=len(group), valid=len(valid), orders_with_repeats=sum(r["repeated"] for r in group),
                           geometry_stable=sum(r["repeat_geometry_stable"] is True for r in group),
                           boards_stable=sum(r["repeat_boards_stable"] is True for r in group),
                           median_search_seconds=median(times) if times else None, p90_search_seconds=percentile(times, .9),
                           median_rss_mib=median(memory) if memory else None, p90_rss_mib=percentile(memory, .9),
                           board_delta=sum(r["delta"] for r in valid))
    return result


def repeat_rows(root):
    grouped = defaultdict(list)
    for path in (root / "off").glob("*.json"):
        order, repeat = path.stem.rsplit("-", 1)
        grouped[order].append(int(repeat))
    return grouped


def experiments_index(paths):
    groups = defaultdict(list)
    for root in paths:
        manifest = checked(root / "manifest.json")
        for path in sorted(root.glob("*.json")):
            if path.name == "manifest.json":
                continue
            result = checked(path)
            identity = result["identity"]
            if identity["git_sha"] != manifest["git_sha"]:
                raise ValueError(f"{path}: inconsistent experiment provenance")
            selected = result.get("selected") or {}
            seed = result.get("seed")
            groups[identity["order"]].append(dict(
                arm=identity["arm"], repeat=identity["repeat"], status=result["status"],
                budget_seconds=manifest["budget"], timeout_seconds=manifest["timeout"],
                seconds=result.get("search_seconds"), process_seconds=result.get("process_seconds"),
                peak_rss_kib=result.get("search_peak_rss_kib"),
                boards=(selected.get("metrics") or {}).get("boards"),
                rank=selected.get("rank"), fingerprint=selected.get("fingerprint"),
                seed=seed, experiment=result.get("experiment"), run=root.name,
                solver_status=result.get("solver_status"), input_fingerprint=identity["input"],
                selected=selected, reference_assisted=bool(seed) or identity["arm"].startswith("reference_")
                or identity["arm"] in {"cp_sat_hint", "cp_sat_witness"}))
    return groups


def area_totals(order):
    fields = ("part_area", "gross_area", "usable_area")
    if order["delta"] is None:
        return None
    return {engine: {key: metrics[key] for key in fields} for engine, metrics in (
        ("cutting", order["cutting"]["metrics"]), ("masar", order["masar"]["selected"]["metrics"]))}


def weighted_utilization(ranked):
    result = {}
    for engine in ("cutting", "masar"):
        area_sets = [row["areas"][engine] for row in ranked]
        part = sum(area["part_area"] for area in area_sets)
        gross = sum(area["gross_area"] for area in area_sets)
        usable = sum(area["usable_area"] for area in area_sets)
        result[engine] = dict(gross=part / gross if gross else None, usable=part / usable if usable else None)
    return result


def experimental_summary(results):
    groups = defaultdict(list)
    for result in results:
        for entry in result["experiment_summary"]:
            groups[(entry["arm"], entry["budget_seconds"], entry["timeout_seconds"])].append(entry)
    return [dict(arm=arm, budget_seconds=budget, timeout_seconds=timeout, orders=len({entry["order"] for entry in items}),
                 statuses=dict(Counter(entry["status"] for entry in items)),
                 observations=len(items), no_pooling_across_different_order_cohorts=True)
            for (arm, budget, timeout), items in sorted(groups.items())]


def build(args):
    from almdina_erp.almdina_erp.presentation.cutting.search_report_html import render_search_report

    audit = checked(args.audit)
    if sha256(args.reference.read_bytes()).hexdigest() != audit["archive_hashes"]["reference"]:
        raise ValueError("the Cases archive differs from the audited reference")
    off_manifest = checked(args.off / "manifest.json")
    on_root = args.on or args.off
    on_manifest = None if args.off_only else checked(on_root / "manifest.json")
    paired_fields = ("git_sha", "settings", "environment", "timeout", "jobs")
    if on_manifest and any(off_manifest["build"][k] != on_manifest["build"][k] for k in paired_fields):
        raise ValueError("OFF and ON must share engine, settings, environment and worker concurrency")
    target = args.output
    target.mkdir(parents=True, exist_ok=True)
    by_witness = {w["order"]: w for w in audit["witnesses"]}
    prices, currency = load_prices(args)
    cutting_timing = timing_rows(args.reference)
    repeats = repeat_rows(args.off)
    experiment_manifests = sorted(args.experiment_root.glob("*/manifest.json")) if args.experiment_root else []
    experiment_runs = sorted(set((args.experiments or []) + [p.parent for p in experiment_manifests]))
    experiments = experiments_index(experiment_runs)
    rows, results = [], []
    stage_stats = defaultdict(lambda: dict(calls=0, seconds=0.0, orders=0, observed_board_gains=0,
                                           candidate_outputs=0, verified_outputs=0,
                                           final_pose_outputs=0, linked_ancestor_outputs=0))
    for case, raw in read_cases(args.reference):
        key = case.order
        if args.order and key not in args.order:
            continue
        input_hash = sha256(raw).hexdigest()
        off = record(args.off, "off", key, args.repeat, off_manifest["build"], input_hash)
        on = record(on_root, "on", key, args.repeat, on_manifest["build"], input_hash) if on_manifest else None
        size_key = f"{case.length/1000:g}x{case.width/1000:g}"
        result = compare(case, audit["records"][key], off, on, by_witness.get(key),
                         price=prices.get(size_key, prices.get("default")), currency=currency)
        result["ranking"]["timing"].update(cutting_reported_ready_seconds=cutting_timing.get(key),
                                            masar_application_seconds=off.get("search_seconds") if off else None,
                                            masar_process_seconds=off.get("process_seconds") if off else None)
        existing_repeats = [record(args.off, "off", key, n, off_manifest["build"], input_hash) if n != args.repeat else off
                            for n in repeats[key]]
        valid_repeats = [entry for entry in existing_repeats if entry and entry["status"] == "valid"]
        repeat_keys = [entry["selected"]["fingerprint"] for entry in valid_repeats]
        repeat_boards = [entry["selected"]["metrics"]["boards"] for entry in valid_repeats]
        result["repeat_stability"] = dict(observed=[entry["status"] for entry in existing_repeats if entry],
                                          geometry_stable=len(set(repeat_keys)) == 1 if len(repeat_keys) > 1 else None,
                                          boards_stable=len(set(repeat_boards)) == 1 if len(repeat_boards) > 1 else None)
        result["experiments"] = []
        for experiment in experiments.get(key, []):
            if experiment["input_fingerprint"] != input_hash:
                raise ValueError(f"{key}: experimental input differs from audited case")
            entry = {k: v for k, v in experiment.items() if k != "selected"}
            if experiment["status"] == "valid":
                arm_rank = evaluate(case, audit["records"][key], experiment)
                entry["research_comparison"] = {k: arm_rank[k] for k in ("winner", "deciding_criterion", "criteria")}
            result["experiments"].append(entry)
        result["root_cause_matrix"] = root_cause_entries(result)
        # Retain only aggregate fields between orders. Trace geometries can reach 16 MiB per run.
        results.append(dict(order=key, masar=None if off is None else {
            k: off.get(k) for k in ("search_seconds", "search_peak_rss_kib")},
                            diagnostic=on is not None, agreement=result["agreement"],
                            stages={"coverage": result["stages"]["coverage"]} if result["stages"] else None,
                            root_cause_matrix=result["root_cause_matrix"], delta=result["delta"],
                            masar_boards=result["masar_boards"], cutting_boards=result["cutting_boards"],
                            lower_bound=result["lower_bound"], areas=area_totals(result),
                            ranking={"economics": result["ranking"]["economics"]},
                            experiment_summary=[dict(order=key, arm=e["arm"], budget_seconds=e["budget_seconds"],
                                                     status=e["status"], timeout_seconds=e["timeout_seconds"]) for e in result["experiments"]]))
        trace_link = None
        if on and on.get("trace"):
            trace_link = f"{key}.trace.html"
            path = target / "orders" / trace_link
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(render_search_report(on["trace"]), encoding="utf-8")
        store_once(target / "orders" / f"{key}.json", envelope(result))
        (target / "orders" / f"{key}.html").write_text(order_html(result, trace_link), encoding="utf-8")
        stage = result["stages"]
        if stage:
            touched = set()
            for s in stage["spans"]:
                stat = stage_stats[s["name"]]
                stat["calls"] += 1
                stat["seconds"] += s.get("elapsed_sec") or 0
                for field in ("candidate_outputs", "verified_outputs"):
                    stat[field] += s[field]
                for field in ("final_pose_outputs", "linked_ancestor_outputs"):
                    stat[field] += len(s[field])
                touched.add(s["name"])
            for name in touched:
                stage_stats[name]["orders"] += 1
            for event in stage["gallery_changes"]:
                if event["boards_improved"] and event["boards_improved"] > 0 and event["stage"]:
                    stage_stats[event["stage"]]["observed_board_gains"] += event["boards_improved"]
        rows.append(dict(order=key, status=result["outcome"] or (off["status"] if off else "missing"),
                         cutting=result["cutting_boards"], masar=result["masar_boards"], delta=result["delta"],
                         bound=result["lower_bound"]["boards"], split=result["split"],
                         seconds=round(off["search_seconds"], 3) if off and "search_seconds" in off else None,
                         rss_mib=round(off["search_peak_rss_kib"]/1024, 1)
                         if off and "search_peak_rss_kib" in off else None,
                         trace_status=on["status"] if on else "missing",
                         trace_integrity=result["trace_integrity"]["valid"] if result["trace_integrity"] else None,
                         trace_geometry_agreement=result["agreement"]["geometry"] if result["agreement"] else None,
                         coverage=stage["coverage"]["status"] if stage else None,
                         rank_winner=result["ranking"]["winner"], rank_decisive=result["ranking"]["deciding_criterion"],
                         savings=(result["ranking"]["economics"] or {}).get("saved"),
                         pieces=sum(p[4] for p in case.pieces),
                         families=len({tuple(sorted(p[2:4])) for p in case.pieces}),
                         repeated=int(len(existing_repeats) > 1),
                         repeat_geometry_stable=result["repeat_stability"]["geometry_stable"],
                         repeat_boards_stable=result["repeat_stability"]["boards_stable"]))
    valid = [r for r in results if r["delta"] is not None]
    priced = [r["ranking"]["economics"] for r in valid if r["ranking"]["economics"]]
    summary = dict(reference=audit["summary"], manifest=off_manifest["build"],
                   diagnostic_manifest=on_manifest["build"] if on_manifest else None,
                   counts=dict(Counter(r["status"] for r in rows)), valid=len(valid),
                   masar_boards=sum(r["masar_boards"] for r in valid),
                   matched_cutting_boards=sum(r["cutting_boards"] for r in valid),
                   saved=sum(max(0, -r["delta"]) for r in valid),
                   extra=sum(max(0, r["delta"]) for r in valid),
                   optimal=sum(r["masar_boards"] == r["lower_bound"]["boards"] for r in valid),
                   gap=sum(r["masar_boards"] - r["lower_bound"]["boards"] for r in valid),
                   median_seconds=median([r["masar"]["search_seconds"] for r in valid]) if valid else 0,
                   median_rss_kib=median([r["masar"]["search_peak_rss_kib"] for r in valid]) if valid else 0,
                   stages=dict(stage_stats), rows=rows, scaling=scaling_rows(rows),
                   ranking_winners=dict(Counter(r["rank_winner"] for r in rows)),
                   decisive_criteria=dict(Counter(r["rank_decisive"] or "tie" for r in rows)),
                   utilization=weighted_utilization(valid),
                   experimental_coverage=experimental_summary(results),
                   economics=dict(currency=currency, priced_orders=len(priced),
                                  saving=str(sum(Decimal(e["saved"]) for e in priced)) if priced else None))
    store_once(target / "summary.json", envelope(summary))
    store_once(target / "root-causes.json", envelope([entry for r in results for entry in r["root_cause_matrix"]]))
    with (target / "orders.csv").open("w", newline="", encoding="utf-8-sig") as file:
        if rows:
            writer = csv.DictWriter(file, fieldnames=rows[0].keys())
            writer.writeheader()
            writer.writerows(rows)
    (target / "index.html").write_text(dashboard(summary, rows), encoding="utf-8")
    (target / "engineering-report.md").write_text(engineering_report(summary, results), encoding="utf-8")
    print(summary["counts"])


def main():
    parser = ArgumentParser(description=__doc__)
    for name in ("audit", "reference", "off"):
        parser.add_argument(f"--{name}", type=Path, required=True)
    diagnostic = parser.add_mutually_exclusive_group()
    diagnostic.add_argument("--on", type=Path)
    diagnostic.add_argument("--off-only", action="store_true")
    parser.add_argument("--experiments", action="append", type=Path)
    parser.add_argument("--experiment-root", type=Path)
    parser.add_argument("--output", type=outside_repo, required=True)
    parser.add_argument("--order", action="append")
    parser.add_argument("--repeat", type=int, default=0)
    prices = parser.add_mutually_exclusive_group()
    prices.add_argument("--board-price", type=decimal_price)
    prices.add_argument("--price-table", type=Path)
    parser.add_argument("--currency")
    build(parser.parse_args())


if __name__ == "__main__":
    main()
