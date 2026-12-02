"""
Build a .pptx that exercises the importer's report paths.

It contains things XynxPPT cannot map 1:1, so opening it must produce a
"불러오기 보고서" with simplified / skipped / approximated items:
  · a chevron shape                     → 도형 모양 단순화
  · a paragraph with two different runs → 혼합 서식 근사
  · a SmartArt graphic frame            → 건너뜀
  · a table with a merged cell          → 병합 셀 근사
  · speaker notes (kept as-is)

Usage: python3 tests/make_report_pptx.py [out.pptx]
"""
import os
import sys

from lxml import etree
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

SMARTART_XML = """<p:graphicFrame
    xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
    xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram">
  <p:nvGraphicFramePr>
    <p:cNvPr id="41" name="SmartArt 1"/>
    <p:cNvGraphicFramePr/>
    <p:nvPr/>
  </p:nvGraphicFramePr>
  <p:xfrm>
    <a:off x="6858000" y="1620000"/>
    <a:ext cx="3657600" cy="2286000"/>
  </p:xfrm>
  <a:graphic>
    <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
      <dgm:relIds r:dm="rId90" r:lo="rId91" r:qs="rId92" r:cs="rId93"/>
    </a:graphicData>
  </a:graphic>
</p:graphicFrame>"""


def build(out_path: str) -> str:
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    # ── slide 1: chevron + mixed runs + SmartArt ──
    s1 = prs.slides.add_slide(prs.slide_layouts[6])
    chev = s1.shapes.add_shape(MSO_SHAPE.CHEVRON, Inches(0.9), Inches(0.9), Inches(3.2), Inches(1.2))
    chev.text_frame.text = "2단계"

    title = s1.shapes.add_textbox(Inches(0.9), Inches(2.5), Inches(7.2), Inches(1.2))
    para = title.text_frame.paragraphs[0]
    run_a = para.add_run()
    run_a.text = "굵은 제목 "
    run_a.font.bold = True
    run_a.font.size = Pt(30)
    run_b = para.add_run()
    run_b.text = "그리고 작은 설명"
    run_b.font.size = Pt(14)

    body = s1.shapes.add_textbox(Inches(0.9), Inches(4.1), Inches(7.2), Inches(2.2))
    body.text_frame.text = "보고서 확인용 본문입니다.\n두 번째 줄"

    s1.shapes._spTree.append(etree.fromstring(SMARTART_XML))
    s1.notes_slide.notes_text_frame.text = "첫 슬라이드 노트 — 보고서에는 나오지 않아야 합니다."

    # ── slide 2: merged table cell ──
    s2 = prs.slides.add_slide(prs.slide_layouts[6])
    heading = s2.shapes.add_textbox(Inches(0.9), Inches(0.7), Inches(8.0), Inches(0.9))
    heading.text_frame.text = "분기 실적 표"

    table = s2.shapes.add_table(3, 3, Inches(0.9), Inches(1.8), Inches(8.0), Inches(3.0)).table
    table.cell(0, 0).text = "구분"
    table.cell(0, 1).text = "Q1"
    table.cell(0, 2).text = "Q2"
    table.cell(1, 0).text = "매출"
    table.cell(1, 1).text = "120"
    table.cell(1, 2).text = "185"
    table.cell(2, 0).text = "성장률"
    table.cell(2, 1).text = "8%"
    table.cell(2, 2).text = "12%"
    table.cell(1, 0).merge(table.cell(1, 1))
    s2.notes_slide.notes_text_frame.text = "표 슬라이드 노트"

    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    prs.save(out_path)
    return out_path


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tests", "out", "report-sample.pptx")
    print(build(target))
