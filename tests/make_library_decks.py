"""
Build the .pptx fixtures for the slide library test.

  sales_v1.pptx  — "분기 매출 요약" + 표 + 노트   (older mtime)
  sales_v2.pptx  — 같은 제목·다른 수치             (newer mtime → 같은 groupKey 의 새 버전)
  trend_v1.pptx  — 차트 슬라이드

Usage: python3 tests/make_library_decks.py <out_dir>
"""
import os
import sys
import time

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _deck(path: str, title: str, body: str, notes: str, with_table: bool, with_chart: bool) -> str:
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    slide = prs.slides.add_slide(prs.slide_layouts[6])

    t = slide.shapes.add_textbox(Inches(0.8), Inches(0.6), Inches(11.5), Inches(1.1))
    t.text_frame.text = title

    b = slide.shapes.add_textbox(Inches(0.8), Inches(1.9), Inches(6.0), Inches(1.2))
    b.text_frame.text = body

    if with_table:
        table = slide.shapes.add_table(2, 2, Inches(0.8), Inches(3.4), Inches(5.0), Inches(1.4)).table
        table.cell(0, 0).text = "구분"
        table.cell(0, 1).text = "금액"
        table.cell(1, 0).text = "1분기"
        table.cell(1, 1).text = body.split()[-1] if body.split() else "120"

    if with_chart:
        data = CategoryChartData()
        data.categories = ["1월", "2월", "3월"]
        data.add_series("사용량", (12, 18, 25))
        slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.8), Inches(3.2),
                               Inches(7.0), Inches(3.4), data)

    if notes:
        slide.notes_slide.notes_text_frame.text = notes
    prs.save(path)
    return path


def build(out_dir: str) -> dict:
    os.makedirs(out_dir, exist_ok=True)
    now = time.time()
    paths = {
        "v1": _deck(os.path.join(out_dir, "sales_v1.pptx"), "분기 매출 요약",
                    "1분기 매출 120억", "초안 노트입니다", True, False),
        "v2": _deck(os.path.join(out_dir, "sales_v2.pptx"), "분기 매출 요약",
                    "1분기 매출 185억", "승인용 수정본", True, False),
        "chart": _deck(os.path.join(out_dir, "trend_v1.pptx"), "월별 추이",
                       "사용량 그래프", "", False, True),
    }
    # v2 가 더 최신 → 같은 groupKey 의 새 버전
    os.utime(paths["v1"], (now - 7200, now - 7200))
    os.utime(paths["v2"], (now - 3600, now - 3600))
    os.utime(paths["chart"], (now - 600, now - 600))
    return paths


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tests", "out", "library")
    for k, v in build(target).items():
        print(k, v)
