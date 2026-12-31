"""Self-contained offline evidence. No order documents or raw snapshots."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from ...application.cutting.inspector import encoded

ASSETS = Path(__file__).parent
LABELS = {
    "Summary": "الملخص", "Execution tree": "شجرة التنفيذ", "Timeline": "الخط الزمني",
    "Geometry replay": "إعادة المشاهدة", "Candidates": "المرشحون", "Decisions": "القرارات",
    "Piece inspector": "مفتش الدرف والألواح", "Nesting": "التعشيق", "Performance": "الأداء والتوقف",
    "Experiments": "التجارب", "Coverage": "التغطية", "Previous": "السابق", "Next": "التالي",
    "Play": "تشغيل", "Pause": "إيقاف مؤقت", "All": "الكل", "Piece": "الدرفة", "Board": "اللوح",
    "Operator": "الخوارزمية", "Candidate": "المرشح", "Group": "المجموعة", "No records": "لا توجد أحداث",
 "Inputs": "المدخلات", "Settings": "الإعدادات", "Published": "المعرض النهائي",
    "Recorded events": "الأحداث المسجلة", "Wall time": "الزمن الكلي",
    "Search score": "درجة البحث", "Industrial rank": "الترتيب الصناعي", "Frame": "الحالة",
 "Different inputs or settings": "المدخلات أو الإعدادات مختلفة",
    "Invalid report": "تقرير غير صالح", "Recorded geometry": "الهندسة المسجلة",
    "Reserved stock only": "مساحة خام محجوزة دون محيط قص",
    "Load summary": "اختر ملف ملخص التشغيل", "No geometry": "لا توجد هندسة مسجلة",
    "Search": "بحث", "Download evidence": "تنزيل الأدلة", "MASAR Inspector": "مختبر MASAR",
    "Open frame": "عرض الحالة",
    "External result": "نتيجة خارجية", "Externally reported": "كما أبلغت الأداة الخارجية",




 "Invalid external benchmark result": "نتيجة المقارنة الخارجية غير صالحة",
}


def html(report, lang="ar", translate=None):
    lang = (lang or "ar").lower().replace("_", "-").split("-")[0]
    labels = {key: translate(key) if translate else value if lang == "ar" else key
              for key, value in LABELS.items()}
    direction = "rtl" if lang in ("ar", "he", "fa", "ps") else "ltr"
    data = encoded(dict(report=report, labels=labels)).decode().replace("<", "\\u003c")
    template = (ASSETS / "inspector.html").read_text(encoding="utf-8")
    return (template.replace("@@lang@@", lang if lang in ("ar", "en", "he", "fa", "ps") else "en")
            .replace("@@direction@@", direction).replace("@@data@@", data)).encode()


def bundle(report, lang="ar", translate=None):
    files = {"report.html": html(report, lang, translate)}
    for name in ("summary", "performance", "candidates", "geometry", "coverage", "events"):
        key = "trace" if name == "events" else name
        value = report[name]
        if name == "summary":
            value = dict(value, manifest=report["manifest"], performance=report["performance"])
        files[key + ".json"] = encoded(value)
    files["manifest.json"] = encoded(dict(report["manifest"], files={
        name: dict(bytes=len(data), sha256=sha256(data).hexdigest()) for name, data in files.items()}))
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=4) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return output.getvalue()
