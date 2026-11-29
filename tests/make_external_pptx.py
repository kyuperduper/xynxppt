"""
Build an "external" .pptx with python-pptx — a deck XynxPPT did not export itself.

It exercises what the importer must understand in real files: 4:3 slide size,
slide background, rounded rect / ellipse / triangle / star, gradient + alpha
fills, rotation, an arrowed line, an embedded picture, a native table with a
header fill, bullets, a shape group and speaker notes.

Usage:  python3 tests/make_external_pptx.py [out.pptx]
"""
import copy
import os
import struct
import sys
import zlib

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import PP_ALIGN
from pptx.util import Emu, Inches, Pt

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main"


def solid_png(path, w=180, h=120, rgb=(46, 120, 210)):
    """A minimal PNG encoder — no Pillow needed."""
    rows = b""
    for _ in range(h):
        rows += b"\x00" + bytes(rgb) * w

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data +
                struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(rows, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    return path


def shape_el(shape):
    return shape._element


def replace_fill_with_gradient(shape, stops, angle_deg=0):
    """Swap the shape's fill for a real <a:gradFill> (python-pptx has no API)."""
    spPr = shape_el(shape).spPr
    from pptx.oxml.ns import qn
    for tag in ("a:noFill", "a:solidFill", "a:gradFill", "a:pattFill", "a:blipFill", "a:grpFill"):
        for node in spPr.findall(qn(tag)):
            spPr.remove(node)
    grad = spPr.makeelement(qn("a:gradFill"), {"rotWithShape": "1"})
    lst = grad.makeelement(qn("a:gsLst"), {})
    for pos, color in stops:
        gs = lst.makeelement(qn("a:gs"), {"pos": str(int(pos * 1000))})
        clr = gs.makeelement(qn("a:srgbClr"), {"val": color})
        gs.append(clr)
        lst.append(gs)
    grad.append(lst)
    lin = grad.makeelement(qn("a:lin"), {"ang": str(int(angle_deg * 60000)), "scaled": "0"})
    grad.append(lin)
    ln = spPr.find(qn("a:ln"))
    if ln is not None:
        spPr.insert(list(spPr).index(ln), grad)
    else:
        spPr.append(grad)


def set_alpha(shape, alpha=0.55):
    """Set fill transparency by injecting <a:alpha> into the solid fill colour."""
    from pptx.oxml.ns import qn
    fill = shape.fill
    fill.solid()
    fill.fore_color.rgb = RGBColor(0xFF, 0x8A, 0x3D)
    srgb = shape_el(shape).spPr.find(qn("a:solidFill")).find(qn("a:srgbClr"))
    alpha_el = srgb.makeelement(qn("a:alpha"), {"val": str(int(alpha * 100000))})
    srgb.append(alpha_el)


def set_bullets(paragraph, char="•"):
    from pptx.oxml.ns import qn
    pPr = paragraph._p.get_or_add_pPr()
    for tag in ("a:buNone", "a:buChar", "a:buAutoNum"):
        for node in pPr.findall(qn(tag)):
            pPr.remove(node)
    bu = pPr.makeelement(qn("a:buChar"), {"char": char})
    pPr.append(bu)


def add_arrow(shape):
    from pptx.oxml.ns import qn
    ln = shape_el(shape).spPr.find(qn("a:ln"))
    if ln is None:
        ln = shape_el(shape).spPr.makeelement(qn("a:ln"), {})
        shape_el(shape).spPr.append(ln)
    tail = ln.makeelement(qn("a:tailEnd"), {"type": "triangle", "w": "med", "len": "med"})
    ln.append(tail)


def build(out_path):
    prs = Presentation()
    prs.slide_width = Inches(10)
    prs.slide_height = Inches(7.5)

    png = solid_png(os.path.join(os.path.dirname(out_path) or ".", "external-picture.png"))

    # ── slide 1: shapes, gradient, transparency, rotation, picture, arrow ──
    s1 = prs.slides.add_slide(prs.slide_layouts[6])
    bg = s1.background
    bg.fill.solid()
    bg.fill.fore_color.rgb = RGBColor(0xF4, 0xF6, 0xFB)

    title = s1.shapes.add_textbox(Inches(0.6), Inches(0.45), Inches(8.6), Inches(0.9))
    tf = title.text_frame
    tf.text = "External Deck"
    tf.paragraphs[0].font.size = Pt(40)
    tf.paragraphs[0].font.bold = True
    tf.paragraphs[0].font.color.rgb = RGBColor(0x14, 0x1A, 0x2B)

    sub = s1.shapes.add_textbox(Inches(0.62), Inches(1.25), Inches(7.6), Inches(0.5))
    sub.text_frame.text = "python-pptx가 만든 4:3 발표자료"
    sub.text_frame.paragraphs[0].font.size = Pt(18)
    sub.text_frame.paragraphs[0].font.color.rgb = RGBColor(0x5B, 0x64, 0x78)

    card = s1.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.7), Inches(2.0), Inches(4.2), Inches(2.3))
    replace_fill_with_gradient(card, [(0, "6E5BFF"), (100, "2FBF8F")], angle_deg=45)
    card.line.color.rgb = RGBColor(0x3B, 0x2F, 0xA8)
    card.line.width = Pt(2)
    card.text_frame.text = "그라데이션 카드"

    pill = s1.shapes.add_shape(MSO_SHAPE.OVAL, Inches(5.3), Inches(2.05), Inches(1.9), Inches(1.1))
    set_alpha(pill, 0.55)

    tri = s1.shapes.add_shape(MSO_SHAPE.ISOSCELES_TRIANGLE, Inches(7.5), Inches(2.1), Inches(1.5), Inches(1.3))
    tri.rotation = 15
    tri.fill.solid()
    tri.fill.fore_color.rgb = RGBColor(0xFF, 0x8A, 0x3D)

    star = s1.shapes.add_shape(MSO_SHAPE.STAR_5_POINT, Inches(5.45), Inches(3.5), Inches(1.5), Inches(1.5))
    star.fill.solid()
    star.fill.fore_color.rgb = RGBColor(0xF2, 0xC0, 0x25)

    line = s1.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(0.8), Inches(4.85), Inches(4.6), Inches(4.85))
    line.line.color.rgb = RGBColor(0x6E, 0x5B, 0xFF)
    line.line.width = Pt(3)
    add_arrow(line)

    s1.shapes.add_picture(png, Inches(5.4), Inches(5.05), width=Inches(3.4))

    # ── slide 2: native table + bullets ──
    s2 = prs.slides.add_slide(prs.slide_layouts[6])
    tb_shape = s2.shapes.add_table(3, 4, Inches(0.6), Inches(1.5), Inches(6.2), Inches(2.2))
    table = tb_shape.table
    data = [["구분", "1분기", "2분기", "3분기"],
            ["매출", "120", "185", "240"],
            ["성장률", "8%", "12%", "19%"]]
    for r, row in enumerate(data):
        for c, val in enumerate(row):
            cell = table.cell(r, c)
            cell.text = val
            cell.text_frame.paragraphs[0].font.size = Pt(14)
            cell.text_frame.paragraphs[0].font.color.rgb = RGBColor(0x28, 0x31, 0x3F)
            cell.fill.solid()
            cell.fill.fore_color.rgb = RGBColor(0xEA, 0xEE, 0xFA) if r == 0 else RGBColor(0xFF, 0xFF, 0xFF)
            if r == 0:
                cell.text_frame.paragraphs[0].font.bold = True

    body = s2.shapes.add_textbox(Inches(0.65), Inches(4.0), Inches(7.4), Inches(2.2))
    tf2 = body.text_frame
    tf2.word_wrap = True
    for i, txt in enumerate(["매출은 3분기 연속 증가", "성장률은 19%까지 가속", "4분기에는 300 목표"]):
        para = tf2.paragraphs[0] if i == 0 else tf2.add_paragraph()
        para.text = txt
        para.font.size = Pt(18)
        para.font.color.rgb = RGBColor(0x3C, 0x46, 0x58)
        set_bullets(para)

    notes = s2.notes_slide.notes_text_frame
    notes.text = "외부 파일 노트입니다. 표와 글머리표가 그대로 복원되어야 합니다."

    # ── slide 3: a native shape group ──
    s3 = prs.slides.add_slide(prs.slide_layouts[6])
    cap = s3.shapes.add_textbox(Inches(0.6), Inches(0.4), Inches(8), Inches(0.7))
    cap.text_frame.text = "그룹으로 묶인 카드"
    cap.text_frame.paragraphs[0].font.size = Pt(28)
    cap.text_frame.paragraphs[0].font.bold = True

    group = s3.shapes.add_group_shape()
    g1 = group.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(1.0), Inches(2.0), Inches(2.4), Inches(1.4))
    g1.fill.solid()
    g1.fill.fore_color.rgb = RGBColor(0xEE, 0xF1, 0xFF)
    g1.text_frame.text = "왼쪽"
    g2 = group.shapes.add_shape(MSO_SHAPE.OVAL, Inches(4.4), Inches(2.0), Inches(1.4), Inches(1.4))
    g2.fill.solid()
    g2.fill.fore_color.rgb = RGBColor(0x2F, 0xBF, 0x8F)

    prs.save(out_path)
    return out_path


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "tests", "out", "external-deck.pptx")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    build(out)
    print("external deck →", out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main()
