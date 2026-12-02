"""
Build the "외부에서 온 .pptx" fixture for the passthrough tests.

이 파일에는 XynxPPT 가 모델로 완전히 옮길 수 없는 것들이 들어 있습니다.

    · 슬라이드 2 — SmartArt(dgm) 다이어그램 + 발표자 노트
    · 슬라이드 3 — 커스텀 도형(custGeom 자유형) + 그림(png)
    · 슬라이드 4 — 네이티브 차트(엑셀 임베드) + 표
    · 슬라이드 5 — 텍스트만
    · 모든 슬라이드 — 순서 확인용 표식 텍스트 MARK-n
    · 슬라이드 레이아웃에 LAYOUT-MARK (레이아웃 파트가 보존되는지 확인용)

Usage:  python3 tests/make_passthrough_deck.py [out.pptx]
"""
import os
import shutil
import struct
import sys
import zipfile
import zlib

from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches, Pt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NSMAP = (
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" '
    'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"'
)

MARK = 'MARK-%d'


def solid_png(path, w=140, h=100, rgb=(32, 96, 180)):
    rows = b""
    for _ in range(h):
        rows += b"\x00" + bytes(rgb) * w

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = (b"\x89PNG\r\n\x1a\n" +
           chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
           chunk(b"IDAT", zlib.compress(rows, 9)) +
           chunk(b"IEND", b""))
    with open(path, "wb") as f:
        f.write(png)
    return path


SMARTART_FRAME = """<p:graphicFrame %s>
  <p:nvGraphicFramePr><p:cNvPr id="901" name="SmartArt 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
  <p:xfrm><a:off x="600000" y="2600000"/><a:ext cx="4200000" cy="2500000"/></p:xfrm>
  <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
    <dgm:relIds r:dm="rIdDgm1" r:lo="rIdDgm2" r:qs="rIdDgm3" r:cs="rIdDgm4"/>
  </a:graphicData></a:graphic>
</p:graphicFrame>""" % NSMAP

SMARTART_DATA = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel %s>
  <dgm:ptLst>
    <dgm:pt modelId="0" type="doc"><dgm:prSet/><dgm:spPr/></dgm:pt>
    <dgm:pt modelId="1"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR"/><a:t>SMARTART-MARK 첫 단계</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="2"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ko-KR"/><a:t>둘째 단계</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
  <dgm:cxnLst>
    <dgm:cxn modelId="100" srcId="1" destId="2" type="parOf"><dgm:prSet/></dgm:cxn>
  </dgm:cxnLst>
  <dgm:bg/><dgm:whole/>
</dgm:dataModel>""" % NSMAP

SMARTART_LAYOUT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:layoutDef %s uniqueId="urn:xynxppt/test/layout">
  <dgm:title val=""/><dgm:desc val=""/>
  <dgm:catLst><dgm:cat type="list" pri="1000"/></dgm:catLst>
  <dgm:sampData/>
  <dgm:styleData/>
  <dgm:clrData/>
  <dgm:layoutNode name="diagram"><dgm:alg type="tx"/><dgm:shape/><dgm:presOf/><dgm:constrLst/><dgm:forEach name="nodes" axis="ch" ptType="node"><dgm:layoutNode name="node"><dgm:alg type="tx"/><dgm:shape/><dgm:presOf axis="self"/><dgm:constrLst/></dgm:layoutNode></dgm:forEach></dgm:layoutNode>
</dgm:layoutDef>""" % NSMAP

SMARTART_STYLE = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:styleDef %s uniqueId="urn:xynxppt/test/style">
  <dgm:styleLbl name="node"><dgm:scene3d/><dgm:sp3d/><dgm:txPr/></dgm:styleLbl>
</dgm:styleDef>""" % NSMAP

SMARTART_COLORS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:colorsDef %s uniqueId="urn:xynxppt/test/colors">
  <dgm:styleLbl name="node"><dgm:fillClrLst meth="repeat"><a:schemeClr val="accent1"/></dgm:fillClrLst><dgm:linClrLst meth="repeat"><a:schemeClr val="accent1"/></dgm:linClrLst><dgm:effectClrLst meth="repeat"/><dgm:txLinClrLst meth="repeat"/><dgm:txFillClrLst meth="repeat"/><dgm:txEffectClrLst meth="repeat"/></dgm:styleLbl>
</dgm:colorsDef>""" % NSMAP

FREEFORM = """<p:sp %s>
  <p:nvSpPr><p:cNvPr id="902" name="자유형 도형"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="3733800" y="2667000"/><a:ext cx="2286000" cy="1714500"/></a:xfrm>
    <a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/>
      <a:rect l="0" t="0" r="r" b="b"/>
      <a:pathLst><a:path w="2286000" h="1714500">
        <a:moveTo><a:pt x="0" y="1714500"/></a:moveTo>
        <a:lnTo><a:pt x="1143000" y="0"/></a:lnTo>
        <a:lnTo><a:pt x="2286000" y="1714500"/></a:lnTo>
        <a:close/>
      </a:path></a:pathLst>
    </a:custGeom>
    <a:solidFill><a:srgbClr val="FFB020"/></a:solidFill>
    <a:ln w="19050"><a:solidFill><a:srgbClr val="8A5A00"/></a:solidFill></a:ln>
  </p:spPr>
  <p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/>
    <a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="ko-KR" sz="1400" b="1"><a:solidFill><a:srgbClr val="3A2600"/></a:solidFill></a:rPr><a:t>FREEFORM-MARK</a:t></a:r></a:p>
  </p:txBody>
</p:sp>""" % NSMAP

CT_DGM = {
    'ppt/diagrams/data1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml',
    'ppt/diagrams/layout1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.diagramLayout+xml',
    'ppt/diagrams/quickStyle1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.diagramStyle+xml',
    'ppt/diagrams/colors1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.diagramColors+xml',
}
REL_DGM = {
    'rIdDgm1': ('../diagrams/data1.xml', 'diagramData'),
    'rIdDgm2': ('../diagrams/layout1.xml', 'diagramLayout'),
    'rIdDgm3': ('../diagrams/quickStyle1.xml', 'diagramQuickStyle'),
    'rIdDgm4': ('../diagrams/colors1.xml', 'diagramColors'),
}
DGM_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramLayout" Target="layout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramQuickStyle" Target="quickStyle1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramColors" Target="colors1.xml"/>
</Relationships>"""


def add_mark(slide, index):
    box = slide.shapes.add_textbox(Inches(0.45), Inches(0.3), Inches(4.2), Inches(0.55))
    box.text_frame.text = MARK % index
    box.text_frame.paragraphs[0].font.size = Pt(20)
    box.text_frame.paragraphs[0].font.bold = True


def build(out_path):
    prs = Presentation()
    prs.slide_width = Inches(10)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    png = solid_png(os.path.join(os.path.dirname(out_path) or ".", "passthrough-picture.png"))

    # 1 — 텍스트만 (이 장만 고칠 것)
    s1 = prs.slides.add_slide(blank)
    add_mark(s1, 1)
    t = s1.shapes.add_textbox(Inches(0.5), Inches(1.2), Inches(8.6), Inches(1.2))
    t.text_frame.text = "첫 장 — 고쳐도 되는 장"
    t.text_frame.paragraphs[0].font.size = Pt(30)

    # 2 — SmartArt + 노트
    s2 = prs.slides.add_slide(blank)
    add_mark(s2, 2)
    t2 = s2.shapes.add_textbox(Inches(0.5), Inches(1.0), Inches(8.4), Inches(0.8))
    t2.text_frame.text = "둘째 장 — SmartArt"
    t2.text_frame.paragraphs[0].font.size = Pt(24)
    s2.notes_slide.notes_text_frame.text = "SmartArt 슬라이드 노트 — 그대로 남아야 합니다."

    # 3 — 커스텀 도형 + 그림 + 노트
    s3 = prs.slides.add_slide(blank)
    add_mark(s3, 3)
    t3 = s3.shapes.add_textbox(Inches(0.5), Inches(1.0), Inches(8.4), Inches(0.8))
    t3.text_frame.text = "셋째 장 — 자유형 + 그림"
    t3.text_frame.paragraphs[0].font.size = Pt(24)
    s3.shapes.add_picture(png, Inches(6.4), Inches(5.2), width=Inches(2.8))
    s3.notes_slide.notes_text_frame.text = "자유형 슬라이드 노트 — 그대로 남아야 합니다."

    # 4 — 차트 + 표
    s4 = prs.slides.add_slide(blank)
    add_mark(s4, 4)
    t4 = s4.shapes.add_textbox(Inches(0.5), Inches(1.0), Inches(8.4), Inches(0.8))
    t4.text_frame.text = "넷째 장 — 차트"
    t4.text_frame.paragraphs[0].font.size = Pt(24)
    data = CategoryChartData()
    data.categories = ["1분기", "2분기", "3분기"]
    data.add_series("매출", (120, 185, 240))
    s4.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.6), Inches(1.9),
                        Inches(5.4), Inches(3.4), data)
    rows = s4.shapes.add_table(2, 2, Inches(6.2), Inches(2.0), Inches(3.2), Inches(1.4))
    rows.table.cell(0, 0).text = "구분"
    rows.table.cell(0, 1).text = "값"
    rows.table.cell(1, 0).text = "합계"
    rows.table.cell(1, 1).text = "545"

    # 5 — 텍스트만 (순서 이동 대상)
    s5 = prs.slides.add_slide(blank)
    add_mark(s5, 5)
    t5 = s5.shapes.add_textbox(Inches(0.5), Inches(1.2), Inches(8.6), Inches(1.2))
    t5.text_frame.text = "다섯째 장 — 옮겨도 그대로"
    t5.text_frame.paragraphs[0].font.size = Pt(30)

    prs.save(out_path)
    _inject(out_path)
    return out_path


def _inject(path):
    """python-pptx 가 못 만드는 것들(SmartArt·custGeom)을 패키지에 직접 넣는다."""
    src = zipfile.ZipFile(path)
    items = [(i, src.read(i.filename)) for i in src.infolist()]
    src.close()

    slide_names = sorted(n for n, _ in ((i.filename, None) for i, _ in items)
                         if n.startswith('ppt/slides/slide') and n.endswith('.xml'))
    slide2_name, slide3_name = slide_names[1], slide_names[2]
    slide2_rels = 'ppt/slides/_rels/%s.rels' % os.path.basename(slide2_name)

    out = []
    for info, data in items:
        name = info.filename
        if name == slide2_name:
            text = data.decode('utf-8')
            text = text.replace('</p:spTree>', SMARTART_FRAME + '</p:spTree>')
            data = text.encode('utf-8')
        elif name == slide3_name:
            text = data.decode('utf-8')
            text = text.replace('</p:spTree>', FREEFORM + '</p:spTree>')
            data = text.encode('utf-8')
        elif name == slide2_rels:
            text = data.decode('utf-8')
            rels = ''.join(
                '<Relationship Id="%s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/%s" Target="%s"/>'
                % (rid, kind, target) for rid, (target, kind) in REL_DGM.items())
            text = text.replace('</Relationships>', rels + '</Relationships>')
            data = text.encode('utf-8')
        elif name == '[Content_Types].xml':
            text = data.decode('utf-8')
            extra = ''.join('<Override PartName="/%s" ContentType="%s"/>' % (p, ct) for p, ct in CT_DGM.items())
            text = text.replace('</Types>', extra + '</Types>')
            data = text.encode('utf-8')
        elif name.startswith('ppt/slideLayouts/slideLayout') and name.endswith('.xml'):
            text = data.decode('utf-8')
            text = text.replace('<p:cSld name="', '<p:cSld name="LAYOUT-MARK ', 1)
            data = text.encode('utf-8')
        out.append((info, data))

    added = [
        ('ppt/diagrams/data1.xml', SMARTART_DATA),
        ('ppt/diagrams/_rels/data1.xml.rels', DGM_RELS),
        ('ppt/diagrams/layout1.xml', SMARTART_LAYOUT),
        ('ppt/diagrams/quickStyle1.xml', SMARTART_STYLE),
        ('ppt/diagrams/colors1.xml', SMARTART_COLORS),
    ]

    tmp = path + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as dst:
        for info, data in out:
            dst.writestr(info, data)
        for name, text in added:
            dst.writestr(name, text.encode('utf-8'))
    shutil.move(tmp, path)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tests", "out", "passthrough-deck.pptx")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    build(out)
    print("passthrough deck →", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
