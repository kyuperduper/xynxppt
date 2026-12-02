"""
XynxPPT deck core — the .figdeck.json document model plus native .pptx I/O.

The JSON schema is exactly the one the web editor uses, so a deck written by the
MCP server opens in https://kyuperduper.github.io/xynxppt/ and vice versa.

Only python-pptx is required for the PowerPoint parts; the model itself is
plain Python + json.
"""
from __future__ import annotations

import base64
import copy
import io
import json
import os
import re
import uuid
from typing import Any, Dict, Iterable, List, Optional

EMU_PER_PX = 9525
PT_PER_PX = 0.75

ASPECT_SIZES = {"16:9": (1280, 720), "4:3": (960, 720)}

SHAPE_PRESETS = {
    "rect": "RECTANGLE",
    "roundRect": "ROUNDED_RECTANGLE",
    "ellipse": "OVAL",
    "triangle": "ISOSCELES_TRIANGLE",
    "diamond": "DIAMOND",
    "star": "STAR_5_POINT",
    "pentagon": "REGULAR_PENTAGON",
    "hexagon": "HEXAGON",
}


class DeckError(Exception):
    """A tool-level problem the caller should see as text, not a protocol error."""


def uid(prefix: str) -> str:
    return prefix + uuid.uuid4().hex[:8]


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def round1(value: float) -> float:
    return round(float(value), 1)


def hex6(color: Optional[str]) -> str:
    """'#7b61ff' / '7b61ff' / 'abc' → '7B61FF'."""
    if not color:
        return "000000"
    c = str(color).strip().lstrip("#")
    if re.fullmatch(r"[0-9a-fA-F]{3}", c):
        c = "".join(ch * 2 for ch in c)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", c):
        raise DeckError(f"색상 값이 올바르지 않습니다: {color!r} (#RRGGBB 형식)")
    return c.upper()


def rgb_display(color: Optional[str]) -> str:
    return "#" + hex6(color)


def px_to_emu(px: float) -> int:
    return int(round(float(px) * EMU_PER_PX))


def px_to_pt(px: float) -> float:
    return round(float(px) * PT_PER_PX, 2)


# ───────────────────────────── element model ─────────────────────────────

ELEMENT_DEFAULTS: Dict[str, Any] = {
    "name": "",
    "x": 100, "y": 100, "w": 240, "h": 140,
    "rotation": 0,
    "opacity": 1,
    "fill": "#7B61FF",
    "fillType": "solid",
    "gradient": {"from": "#6E5BFF", "to": "#2FBF8F", "angle": 90},
    "stroke": None,
    "strokeWidth": 0,
    "radius": 0,
    "shape": "rect",
    "shadow": {"on": False, "color": "#101828", "opacity": 0.35, "blur": 18, "dx": 0, "dy": 8},
    "text": "",
    "fontFamily": "Noto Sans KR",
    "fontSize": 32,
    "fontWeight": 400,
    "align": "left",
    "valign": "top",
    "color": "#101828",
    "lineHeight": 1.25,
    "letterSpacing": 0,
    "bullet": False,
    "src": None,
    "arrow": False,
    "locked": False,
    "visible": True,
    "flipX": False,
    "flipY": False,
}


def new_element(kind: str, **patch: Any) -> Dict[str, Any]:
    el = copy.deepcopy(ELEMENT_DEFAULTS)
    el["id"] = uid("el_")
    el["type"] = kind
    if kind in ("text", "line"):
        el["fill"] = None
    if kind == "text":
        el["w"], el["h"] = 420, 64
    if kind == "line":
        el["stroke"], el["strokeWidth"], el["h"] = "#101828", 3, 3
    if kind == "group":
        el["fill"] = None
        el["children"] = []
    if kind == "frame":
        el.update({"children": [], "fill": "#FFFFFF", "clipContent": True, "w": 480, "h": 320})
    if kind == "instance":
        el.update({"children": [], "fill": None, "componentId": None, "self": None,
                   "syncW": None, "syncH": None})
    if kind == "table":
        rows = int(patch.get("rows") or 3)
        cols = int(patch.get("cols") or 3)
        el.update({
            "fill": "#FFFFFF", "w": 560, "h": 300, "rows": rows, "cols": cols,
            "cells": [[{"text": "", "fill": None, "color": None, "bold": None, "align": None}
                       for _ in range(cols)] for _ in range(rows)],
            "headerRow": True, "headerFill": "#F1F3F9", "headerColor": "#101828",
            "borderColor": "#D8DEE9", "borderWidth": 2, "fontSize": 18, "cellPad": 14,
            "valign": "middle",
        })
    if kind == "chart":
        el.update({
            "fill": None, "w": 560, "h": 340, "chartType": "bar",
            "labels": ["1월", "2월", "3월", "4월"], "values": [42, 68, 55, 81],
            "seriesName": "시리즈 1", "chartTitle": "", "showLegend": True, "palette": None,
        })
    el.update(patch)
    if not el.get("name"):
        el["name"] = default_name(el)
    return el


def default_name(el: Dict[str, Any]) -> str:
    kind = el.get("type")
    if kind == "rect" and el.get("shape") not in (None, "rect"):
        return {"triangle": "삼각형", "diamond": "다이아몬드", "star": "별",
                "pentagon": "오각형", "hexagon": "육각형"}.get(el["shape"], "도형")
    text = re.sub(r"\s+", " ", el.get("text") or "").strip()
    if kind == "text" and text:
        return text[:18] + ("…" if len(text) > 18 else "")
    if kind == "chart":
        return {"bar": "막대 차트", "line": "꺾은선 차트", "pie": "원형 차트"}.get(el.get("chartType"), "차트")
    if kind == "table":
        return f"표 {el.get('rows', 0)}×{el.get('cols', 0)}"
    return {"rect": "사각형", "ellipse": "원", "line": "선", "text": "텍스트",
            "image": "이미지", "table": "표", "chart": "차트", "group": "그룹",
            "frame": "프레임", "instance": "인스턴스"}.get(kind, "요소")


def blank_slide(name: str = "") -> Dict[str, Any]:
    return {"id": uid("sl_"), "name": name, "background": "#FFFFFF",
            "elements": [], "notes": "", "transition": "none"}


def create_doc(title: str = "Untitled deck", aspect: str = "16:9") -> Dict[str, Any]:
    if aspect not in ASPECT_SIZES:
        raise DeckError("aspect는 '16:9' 또는 '4:3'만 지원합니다")
    w, h = ASPECT_SIZES[aspect]
    doc = {"app": "figdeck", "version": 2, "title": title or "Untitled deck",
           "aspect": aspect, "slideW": w, "slideH": h, "slides": []}
    doc["slides"].append(blank_slide("슬라이드 1"))
    return doc


CONTAINER_KINDS = ("group", "frame", "instance")

# 컴포넌트 인스턴스에서 개별로 바뀔 수 있는 속성 — web/js/components.js 의 OVERRIDE_KEYS 와 같습니다.
OVERRIDE_KEYS = (
    "text", "fill", "fillType", "gradient", "stroke", "strokeWidth", "radius", "opacity",
    "color", "fontFamily", "fontSize", "fontWeight", "align", "valign", "lineHeight",
    "letterSpacing", "bullet", "src",
    "chartType", "chartTitle", "labels", "values", "seriesName", "showLegend",
    "cells", "rows", "cols", "headerRow", "headerFill", "headerColor",
)


def apply_instance_overrides(el: Dict[str, Any]) -> Dict[str, Any]:
    """인스턴스의 개별 수정(overrides)을 자식에 반영한다.

    웹 내보내기(exporter.js)는 syncAll 이 이미 반영한 children 을 그리므로 결과가 같다.
    JSON 으로만 받은 덱(children 이 마스터 그대로인 경우)도 같은 모양으로 내보내기 위해
    여기서도 childId 기준으로 한 번 더 적용한다.
    """
    if not isinstance(el, dict) or el.get("type") != "instance":
        return el
    overrides = el.get("overrides") or {}
    if not isinstance(overrides, dict) or not overrides:
        return el

    def walk(node: Dict[str, Any]) -> None:
        for child in node.get("children") or []:
            if not isinstance(child, dict):
                continue
            cid = child.get("childId")
            ov = overrides.get(cid) if cid else None
            if isinstance(ov, dict):
                for key, value in ov.items():
                    if key in OVERRIDE_KEYS:
                        child[key] = copy.deepcopy(value)
            walk(child)

    walk(el)
    self_el = el.get("self")
    self_ov = overrides.get("@self")
    if isinstance(self_el, dict) and isinstance(self_ov, dict):
        for key, value in self_ov.items():
            if key in OVERRIDE_KEYS:
                self_el[key] = copy.deepcopy(value)
    return el


def _normalize_container(merged: Dict[str, Any], el: Dict[str, Any]) -> Dict[str, Any]:
    """group·frame·instance 의 자식(과 instance 의 self)을 정규화한다."""
    if merged["type"] in CONTAINER_KINDS:
        merged["children"] = [normalize_element(c) for c in (el.get("children") or [])]
    if merged["type"] == "instance":
        self_el = el.get("self")
        if isinstance(self_el, dict) and self_el:
            base_self = new_element("rect", id=self_el.get("id") or uid("el_"))
            merged_self = {**base_self, **self_el}
            merged_self["children"] = []
            merged["self"] = merged_self
        else:
            merged["self"] = None
    return merged


def normalize_doc(doc: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(doc, dict):
        raise DeckError("덱 파일이 JSON 객체가 아닙니다")
    if doc.get("app") not in (None, "figdeck"):
        raise DeckError("figdeck(.figdeck.json) 문서가 아닙니다")
    doc.setdefault("app", "figdeck")
    doc.setdefault("version", 2)
    doc.setdefault("title", "Untitled deck")
    aspect = doc.get("aspect") or "16:9"
    width, height = ASPECT_SIZES.get(aspect, (doc.get("slideW") or 1280, doc.get("slideH") or 720))
    doc["aspect"] = aspect if aspect in ASPECT_SIZES else "16:9"
    doc["slideW"] = doc.get("slideW") or width
    doc["slideH"] = doc.get("slideH") or height
    slides = doc.get("slides") or []
    for slide in slides:
        slide.setdefault("id", uid("sl_"))
        slide.setdefault("background", "#FFFFFF")
        slide.setdefault("notes", "")
        slide.setdefault("transition", "none")
        elements = slide.get("elements") or []
        for el in elements:
            base = new_element(el.get("type") or "rect", id=el.get("id") or uid("el_"))
            merged = {**base, **el}
            merged["id"] = el.get("id") or base["id"]
            if merged["type"] in CONTAINER_KINDS:
                merged = _normalize_container(merged, el)
            if merged["type"] == "table":
                rows = int(merged.get("rows") or len(merged.get("cells") or []) or 1)
                cols = int(merged.get("cols") or ((merged.get("cells") or [[None]])[0].__len__()) or 1)
                cells = merged.get("cells") or []
                merged["cells"] = [
                    [{"text": "", "fill": None, "color": None, "bold": None, "align": None,
                      **((cells[r][c] if r < len(cells) and c < len(cells[r]) else {}) or {})}
                     for c in range(cols)] for r in range(rows)]
                merged["rows"], merged["cols"] = rows, cols
            if merged["type"] == "chart":
                merged["values"] = [float(v) if str(v).replace(".", "", 1).lstrip("-").isdigit() else 0
                                    for v in (merged.get("values") or [])]
                merged["labels"] = [str(v) for v in (merged.get("labels") or [])]
            if not merged.get("name"):
                merged["name"] = default_name(merged)
            slide_el = merged
            index = elements.index(el)
            elements[index] = slide_el
        slide["elements"] = elements
    if not slides:
        slides.append(blank_slide("슬라이드 1"))
    doc["slides"] = slides
    return doc


def normalize_element(el: Dict[str, Any]) -> Dict[str, Any]:
    base = new_element(el.get("type") or "rect", id=el.get("id") or uid("el_"))
    merged = {**base, **el}
    merged["id"] = el.get("id") or base["id"]
    if merged["type"] in CONTAINER_KINDS:
        merged = _normalize_container(merged, el)
    if not merged.get("name"):
        merged["name"] = default_name(merged)
    return merged


def doc_stats(doc: Dict[str, Any]) -> Dict[str, int]:
    stats = {"slides": len(doc["slides"]), "elements": 0, "text": 0, "shapes": 0,
             "images": 0, "tables": 0, "charts": 0, "groups": 0, "notes": 0}
    bucket = {"text": "text", "image": "images", "table": "tables",
              "chart": "charts", "group": "groups"}

    def walk(elements: Iterable[Dict[str, Any]]) -> None:
        for el in elements:
            stats["elements"] += 1
            kind = el.get("type")
            if kind in CONTAINER_KINDS:
                stats["groups"] += 1
                walk(el.get("children") or [])
            else:
                stats[bucket.get(kind, "shapes")] += 1

    for slide in doc["slides"]:
        walk(slide.get("elements") or [])
        if str(slide.get("notes") or "").strip():
            stats["notes"] += 1
    return stats


# ───────────────────────────── deck store ─────────────────────────────

class DeckStore:
    """Reads and writes .figdeck.json files, one default deck per server."""

    def __init__(self, root: str, default_deck: str = "deck.figdeck.json"):
        self.root = os.path.abspath(root)
        self.default_path = default_deck if os.path.isabs(default_deck) else os.path.join(self.root, default_deck)

    # -- paths ----------------------------------------------------------
    def resolve(self, path: Optional[str]) -> str:
        if not path:
            return self.default_path
        return path if os.path.isabs(path) else os.path.join(self.root, path)

    def load(self, path: Optional[str] = None) -> Dict[str, Any]:
        full = self.resolve(path)
        if not os.path.exists(full):
            raise DeckError(f"덱 파일이 없습니다: {full} (먼저 create_deck을 호출하세요)")
        try:
            with open(full, "r", encoding="utf-8") as f:
                data = json.load(f)
        except json.JSONDecodeError as exc:
            raise DeckError(f"덱 파일 JSON을 해석할 수 없습니다: {full} — {exc}") from exc
        return normalize_doc(data)

    def save(self, doc: Dict[str, Any], path: Optional[str] = None) -> str:
        full = self.resolve(path)
        os.makedirs(os.path.dirname(full) or ".", exist_ok=True)
        tmp = full + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(doc, f, ensure_ascii=False, indent=2)
        os.replace(tmp, full)
        return full

    # -- helpers --------------------------------------------------------
    @staticmethod
    def slide(doc: Dict[str, Any], index: Optional[int]) -> Dict[str, Any]:
        slides = doc["slides"]
        if index is None:
            return slides[-1]
        if not isinstance(index, int) or index < 1 or index > len(slides):
            raise DeckError(f"슬라이드 번호가 범위를 벗어났습니다: {index} (1~{len(slides)})")
        return slides[index - 1]

    @staticmethod
    def find_element(slide: Dict[str, Any], element_id: str) -> Dict[str, Any]:
        for el in slide["elements"]:
            if el["id"] == element_id:
                return el
            if el.get("type") in CONTAINER_KINDS:
                for child in el.get("children") or []:
                    if child["id"] == element_id:
                        return child
        raise DeckError(f"요소를 찾지 못했습니다: {element_id}")

    @staticmethod
    def remove_element(slide: Dict[str, Any], element_id: str) -> bool:
        for el in list(slide["elements"]):
            if el["id"] == element_id:
                slide["elements"].remove(el)
                return True
            if el.get("type") in CONTAINER_KINDS:
                for child in list(el.get("children") or []):
                    if child["id"] == element_id:
                        el["children"].remove(child)
                        return True
        return False


# ───────────────────────────── OOXML helpers (export) ─────────────────────────────

def _qn(tag: str):
    from pptx.oxml.ns import qn
    return qn(tag)


def _set_alpha(shape, opacity: float) -> None:
    """Fill transparency: <a:alpha val="..."> inside the solid fill colour."""
    from pptx.oxml.ns import qn
    spPr = shape._element.spPr
    solid = spPr.find(qn("a:solidFill"))
    if solid is None:
        return
    clr = solid[0]
    for old in clr.findall(qn("a:alpha")):
        clr.remove(old)
    alpha = clr.makeelement(qn("a:alpha"), {"val": str(int(clamp(opacity, 0, 1) * 100000))})
    clr.append(alpha)


def _set_gradient(shape, spec: Dict[str, Any], opacity: float = 1.0) -> None:
    from pptx.oxml.ns import qn
    spPr = shape._element.spPr
    for tag in ("a:noFill", "a:solidFill", "a:gradFill", "a:pattFill", "a:blipFill", "a:grpFill"):
        for node in spPr.findall(qn(tag)):
            spPr.remove(node)
    grad = spPr.makeelement(qn("a:gradFill"), {"rotWithShape": "1"})
    lst = grad.makeelement(qn("a:gsLst"), {})
    for pos, color in ((0, spec.get("from") or "#6E5BFF"), (100000, spec.get("to") or "#2FBF8F")):
        gs = lst.makeelement(qn("a:gs"), {"pos": str(pos)})
        clr = gs.makeelement(qn("a:srgbClr"), {"val": hex6(color)})
        if opacity < 1:
            clr.append(clr.makeelement(qn("a:alpha"), {"val": str(int(opacity * 100000))}))
        gs.append(clr)
        lst.append(gs)
    grad.append(lst)
    try:
        angle = float(spec.get("angle") if spec.get("angle") is not None else 90)
    except (TypeError, ValueError):
        angle = 90.0
    lin = grad.makeelement(qn("a:lin"), {"ang": str(int(round(((angle - 90) % 360) * 60000))), "scaled": "0"})
    grad.append(lin)
    ln = spPr.find(qn("a:ln"))
    if ln is not None:
        spPr.insert(list(spPr).index(ln), grad)
    else:
        spPr.append(grad)


def _set_bullet(paragraph, char: str = "•") -> None:
    from pptx.oxml.ns import qn
    pPr = paragraph._p.get_or_add_pPr()
    pPr.set("marL", "285750")
    pPr.set("indent", "-285750")
    for tag in ("a:buNone", "a:buChar", "a:buAutoNum"):
        for node in pPr.findall(qn(tag)):
            pPr.remove(node)
    pPr.append(pPr.makeelement(qn("a:buChar"), {"char": char}))


def _set_arrow(shape, on: bool = True) -> None:
    from pptx.oxml.ns import qn
    spPr = shape._element.spPr
    ln = spPr.find(qn("a:ln"))
    if ln is None:
        ln = spPr.makeelement(qn("a:ln"), {})
        spPr.append(ln)
    for tag in ("a:headEnd", "a:tailEnd"):
        for node in ln.findall(qn(tag)):
            ln.remove(node)
    if on:
        ln.append(ln.makeelement(qn("a:tailEnd"), {"type": "triangle", "w": "med", "len": "med"}))


ALIGN_MAP = {"left": "LEFT", "center": "CENTER", "right": "RIGHT", "justify": "JUSTIFY"}
ANCHOR_MAP = {"top": "TOP", "middle": "MIDDLE", "bottom": "BOTTOM"}


def _style_run(run, el: Dict[str, Any], size_px: Optional[float] = None) -> None:
    from pptx.dml.color import RGBColor
    from pptx.util import Pt
    font = run.font
    font.size = Pt(px_to_pt(size_px or el.get("fontSize") or 32))
    font.bold = (el.get("fontWeight") or 400) >= 600
    if el.get("fontFamily"):
        font.name = el["fontFamily"]
    try:
        font.color.rgb = RGBColor.from_string(hex6(el.get("color") or "#101828"))
    except Exception:  # noqa: BLE001 — a theme colour is fine to drop
        pass
    spacing = el.get("letterSpacing") or 0
    if spacing:
        rPr = run._r.get_or_add_rPr()
        rPr.set("spc", str(int(px_to_pt(spacing) * 100)))


def _add_text(slide, el: Dict[str, Any]):
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.util import Emu
    box = slide.shapes.add_textbox(Emu(px_to_emu(el["x"])), Emu(px_to_emu(el["y"])),
                                   Emu(px_to_emu(max(1, el["w"]))), Emu(px_to_emu(max(1, el["h"]))))
    tf = box.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = getattr(MSO_ANCHOR, ANCHOR_MAP.get(el.get("valign") or "top", "TOP"))
    lines = str(el.get("text") or "").split("\n")
    for i, line in enumerate(lines):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.alignment = getattr(PP_ALIGN, ALIGN_MAP.get(el.get("align") or "left", "LEFT"))
        if el.get("lineHeight"):
            para.line_spacing = float(el["lineHeight"])
        if el.get("bullet"):
            _set_bullet(para)
        run = para.add_run()
        run.text = line
        _style_run(run, el)
    if el.get("rotation"):
        box.rotation = float(el["rotation"])
    return box


def _add_shape(slide, el: Dict[str, Any]):
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Emu
    preset = "OVAL" if el["type"] == "ellipse" else SHAPE_PRESETS.get(el.get("shape") or "rect", "RECTANGLE")
    if preset == "RECTANGLE" and (el.get("radius") or 0) > 0:
        preset = "ROUNDED_RECTANGLE"
    shape = slide.shapes.add_shape(
        getattr(MSO_SHAPE, preset),
        Emu(px_to_emu(el["x"])), Emu(px_to_emu(el["y"])),
        Emu(px_to_emu(max(1, el["w"]))), Emu(px_to_emu(max(1, el["h"]))),
    )
    opacity = el.get("opacity")
    opacity = 1 if opacity is None else float(opacity)
    if el.get("fillType") == "gradient":
        _set_gradient(shape, el.get("gradient") or {}, opacity)
    elif el.get("fill"):
        shape.fill.solid()
        shape.fill.fore_color.rgb = _rgb(el["fill"])
        if opacity < 1:
            _set_alpha(shape, opacity)
    else:
        shape.fill.background()
    if el.get("stroke") and (el.get("strokeWidth") or 0) > 0:
        from pptx.util import Pt
        shape.line.color.rgb = _rgb(el["stroke"])
        shape.line.width = Pt(px_to_pt(el["strokeWidth"]))
        _set_arrow(shape, bool(el.get("arrow")))
    else:
        shape.line.fill.background()
    if preset == "ROUNDED_RECTANGLE" and el.get("radius"):
        try:
            shape.adjustments[0] = clamp(float(el["radius"]) / max(1.0, min(el["w"], el["h"])), 0, 0.5)
        except Exception:  # noqa: BLE001
            pass
    if el.get("rotation"):
        shape.rotation = float(el["rotation"])
    if el.get("text"):
        tf = shape.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = _anchor(el.get("valign"))
        for i, line in enumerate(str(el["text"]).split("\n")):
            para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            para.alignment = _align(el.get("align"))
            run = para.add_run()
            run.text = line
            _style_run(run, el)
    return shape


def _rgb(color: str):
    from pptx.dml.color import RGBColor
    return RGBColor.from_string(hex6(color))


def _align(value: Optional[str]):
    from pptx.enum.text import PP_ALIGN
    return getattr(PP_ALIGN, ALIGN_MAP.get(value or "left", "LEFT"))


def _anchor(value: Optional[str]):
    from pptx.enum.text import MSO_ANCHOR
    return getattr(MSO_ANCHOR, ANCHOR_MAP.get(value or "top", "TOP"))


def _add_line(slide, el: Dict[str, Any]):
    from pptx.enum.shapes import MSO_CONNECTOR
    from pptx.util import Emu, Pt
    x, y, w, h = float(el["x"]), float(el["y"]), max(1.0, float(el["w"])), max(1.0, float(el["h"]))
    x1 = x + (w if el.get("flipX") else 0)
    y1 = y + (h if el.get("flipY") else 0)
    x2 = x + (0 if el.get("flipX") else w)
    y2 = y + (0 if el.get("flipY") else h)
    shape = slide.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Emu(px_to_emu(x1)), Emu(px_to_emu(y1)),
                                       Emu(px_to_emu(x2)), Emu(px_to_emu(y2)))
    shape.line.color.rgb = _rgb(el.get("stroke") or "#101828")
    shape.line.width = Pt(px_to_pt(max(1, el.get("strokeWidth") or 2)))
    _set_arrow(shape, bool(el.get("arrow")))
    if el.get("rotation"):
        shape.rotation = float(el["rotation"])
    return shape


def _data_url_bytes(src: str) -> bytes:
    if not src:
        raise DeckError("이미지 요소에 src(data URL)가 없습니다")
    if src.startswith("data:"):
        head, _, payload = src.partition(",")
        if ";base64" not in head:
            raise DeckError("이미지는 base64 data URL이어야 합니다")
        return base64.b64decode(payload)
    if os.path.exists(src):
        with open(src, "rb") as f:
            return f.read()
    if src.startswith("http"):
        raise DeckError("원격 URL 이미지는 지원하지 않습니다 — data URL 또는 로컬 경로를 쓰세요")
    return base64.b64decode(src)


def _add_image(slide, el: Dict[str, Any]):
    from pptx.util import Emu
    blob = _data_url_bytes(el.get("src"))
    pic = slide.shapes.add_picture(io.BytesIO(blob), Emu(px_to_emu(el["x"])), Emu(px_to_emu(el["y"])),
                                   Emu(px_to_emu(max(1, el["w"]))), Emu(px_to_emu(max(1, el["h"]))))
    if el.get("rotation"):
        pic.rotation = float(el["rotation"])
    return pic


def _add_table(slide, el: Dict[str, Any]):
    from pptx.util import Emu, Pt
    rows, cols = int(el.get("rows") or 0), int(el.get("cols") or 0)
    if rows < 1 or cols < 1:
        raise DeckError("표는 rows/cols가 1 이상이어야 합니다")
    shape = slide.shapes.add_table(rows, cols, Emu(px_to_emu(el["x"])), Emu(px_to_emu(el["y"])),
                                   Emu(px_to_emu(max(20, el["w"]))), Emu(px_to_emu(max(20, el["h"]))))
    table = shape.table
    cells = el.get("cells") or []
    for c in range(cols):
        table.columns[c].width = Emu(px_to_emu(el["w"]) // cols)
    for r in range(rows):
        table.rows[r].height = Emu(px_to_emu(el["h"]) // rows)
        for c in range(cols):
            cell = table.cell(r, c)
            data = (cells[r][c] if r < len(cells) and c < len(cells[r]) else {}) or {}
            cell.text = str(data.get("text") or "")
            cell.vertical_anchor = _anchor(el.get("valign") or "middle")
            fill = data.get("fill") or (el.get("headerFill") if el.get("headerRow") and r == 0 else el.get("fill"))
            if fill:
                cell.fill.solid()
                cell.fill.fore_color.rgb = _rgb(fill)
            for para in cell.text_frame.paragraphs:
                para.alignment = _align(data.get("align") or "left")
                for run in para.runs:
                    run.font.size = Pt(px_to_pt(el.get("fontSize") or 18))
                    run.font.bold = bool(data.get("bold") if data.get("bold") is not None
                                         else (el.get("headerRow") and r == 0))
                    color = data.get("color") or (el.get("headerColor") if el.get("headerRow") and r == 0 else "#28313F")
                    try:
                        run.font.color.rgb = _rgb(color)
                    except Exception:  # noqa: BLE001
                        pass
    return shape


def _add_chart(slide, el: Dict[str, Any]):
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
    from pptx.util import Emu
    kind = (el.get("chartType") or "bar").lower()
    chart_type = {
        "bar": XL_CHART_TYPE.COLUMN_CLUSTERED,
        "line": XL_CHART_TYPE.LINE_MARKERS,
        "pie": XL_CHART_TYPE.PIE,
    }.get(kind, XL_CHART_TYPE.COLUMN_CLUSTERED)
    labels = [str(v) for v in (el.get("labels") or [])]
    values = [float(v or 0) for v in (el.get("values") or [])]
    if len(labels) < len(values):
        labels += [str(i + 1) for i in range(len(labels), len(values))]
    data = CategoryChartData()
    data.categories = labels[:max(len(values), 1)]
    data.add_series(el.get("seriesName") or "시리즈 1", values)
    frame = slide.shapes.add_chart(chart_type, Emu(px_to_emu(el["x"])), Emu(px_to_emu(el["y"])),
                                   Emu(px_to_emu(max(40, el["w"]))), Emu(px_to_emu(max(40, el["h"]))), data)
    chart = frame.chart
    chart.has_legend = bool(el.get("showLegend", True))
    if chart.has_legend:
        chart.legend.position = XL_LEGEND_POSITION.BOTTOM
        chart.legend.include_in_layout = False
    title = str(el.get("chartTitle") or "").strip()
    chart.has_title = bool(title)
    if title:
        chart.chart_title.text_frame.text = title
    return frame


def add_element_to_slide(slide, el: Dict[str, Any]) -> None:
    kind = el.get("type")
    if el.get("visible") is False:
        return
    if kind in CONTAINER_KINDS:
        if kind == "instance":
            el = apply_instance_overrides(copy.deepcopy(el))
        # 웹 내보내기와 같게: 컨테이너의 배경(frame/instance)을 먼저 그린 뒤, 자식은 화면 위치를 유지해 펼친다.
        bg = el if kind == "frame" else (el.get("self") or {} if kind == "instance" else None)
        if isinstance(bg, dict) and bg:
            has_paint = bool(bg.get("fill")) or bg.get("fillType") == "gradient" or \
                (bg.get("stroke") and float(bg.get("strokeWidth") or 0) > 0)
            if has_paint:
                shape_el = dict(bg)
                shape_el.update({"type": "rect", "rotation": 0, "text": "",
                                 "x": el.get("x", 0), "y": el.get("y", 0),
                                 "w": max(1, el.get("w") or 1), "h": max(1, el.get("h") or 1)})
                _add_shape(slide, shape_el)
        ox = float(el.get("x") or 0)
        oy = float(el.get("y") or 0)
        for child in el.get("children") or []:
            moved = copy.deepcopy(child)
            moved["x"] = round1(float(child.get("x", 0)) + ox)
            moved["y"] = round1(float(child.get("y", 0)) + oy)
            add_element_to_slide(slide, moved)
        return
    if kind == "text":
        _add_text(slide, el)
    elif kind in ("rect", "ellipse"):
        _add_shape(slide, el)
    elif kind == "line":
        _add_line(slide, el)
    elif kind == "image":
        _add_image(slide, el)
    elif kind == "table":
        _add_table(slide, el)
    elif kind == "chart":
        _add_chart(slide, el)
    else:
        raise DeckError(f"내보낼 수 없는 요소 형식입니다: {kind}")


# ───────────────────────────── .pptx export ─────────────────────────────

def export_pptx(doc: Dict[str, Any], out_path: str) -> Dict[str, Any]:
    """Write a native, editable .pptx from the deck document."""
    try:
        from pptx import Presentation
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise DeckError("python-pptx가 필요합니다: pip install python-pptx") from exc

    doc = normalize_doc(doc)
    prs = Presentation()
    prs.slide_width = px_to_emu(doc["slideW"])
    prs.slide_height = px_to_emu(doc["slideH"])
    blank_layout = prs.slide_layouts[6]

    for slide_doc in doc["slides"]:
        slide = prs.slides.add_slide(blank_layout)
        try:
            slide.background.fill.solid()
            slide.background.fill.fore_color.rgb = _rgb(slide_doc.get("background") or "#FFFFFF")
        except Exception:  # noqa: BLE001 — background is cosmetic
            pass
        for el in slide_doc.get("elements") or []:
            add_element_to_slide(slide, el)
        notes = str(slide_doc.get("notes") or "").strip()
        if notes:
            slide.notes_slide.notes_text_frame.text = notes

    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    prs.save(out_path)
    return {"path": os.path.abspath(out_path), "bytes": os.path.getsize(out_path), "slides": len(doc["slides"])}


# ───────────────────────────── .pptx import ─────────────────────────────

AUTO_SHAPE_MAP = {
    "ROUNDED_RECTANGLE": ("rect", "rect"),
    "RECTANGLE": ("rect", "rect"),
    "OVAL": ("ellipse", "rect"),
    "ISOSCELES_TRIANGLE": ("rect", "triangle"),
    "RIGHT_TRIANGLE": ("rect", "triangle"),
    "DIAMOND": ("rect", "diamond"),
    "STAR_5_POINT": ("rect", "star"),
    "REGULAR_PENTAGON": ("rect", "pentagon"),
    "HEXAGON": ("rect", "hexagon"),
}

CHART_KIND = {
    "COLUMN_CLUSTERED": "bar", "COLUMN_STACKED": "bar", "COLUMN_STACKED_100": "bar",
    "BAR_CLUSTERED": "bar", "THREE_D_COLUMN": "bar", "THREE_D_BAR": "bar",
    "LINE": "line", "LINE_MARKERS": "line", "LINE_STACKED": "line",
    "AREA": "line", "AREA_STACKED": "line", "XY_SCATTER": "line",
    "PIE": "pie", "DOUGHNUT": "pie", "THREE_D_PIE": "pie",
}


def _emu_to_px(emu: Optional[int], px_per_emu: float) -> float:
    return round1((emu or 0) * px_per_emu)


def _alpha_of(spPr) -> float:
    from pptx.oxml.ns import qn
    if spPr is None:
        return 1.0
    for solid in spPr.findall(qn("a:solidFill")):
        if len(solid) and solid[0].find(qn("a:alpha")) is not None:
            return clamp(int(solid[0].find(qn("a:alpha")).get("val")) / 100000.0, 0, 1)
    return 1.0


def _gradient_of(spPr) -> Optional[Dict[str, Any]]:
    from pptx.oxml.ns import qn
    if spPr is None:
        return None
    grad = spPr.find(qn("a:gradFill"))
    if grad is None:
        return None
    stops = []
    lst = grad.find(qn("a:gsLst"))
    for gs in (lst if lst is not None else []):
        clr = gs.find(qn("a:srgbClr"))
        if clr is not None:
            stops.append((int(gs.get("pos") or 0), "#" + (clr.get("val") or "000000").upper()))
    if not stops:
        return None
    stops.sort()
    lin = grad.find(qn("a:lin"))
    angle = 90
    if lin is not None:
        angle = round(((int(lin.get("ang") or 0) / 60000.0) + 90) % 360, 1)
    return {"from": stops[0][1], "to": stops[-1][1], "angle": angle}


def _text_of_frame(tf) -> Dict[str, Any]:
    from pptx.enum.text import PP_ALIGN
    lines: List[str] = []
    first_size = 0.0
    color = None
    bold = False
    align = None
    bullet = False
    line_height = None
    for para in tf.paragraphs:
        text = "".join(run.text or "" for run in para.runs)
        lines.append(text)
        if para.alignment is not None and align is None:
            align = {PP_ALIGN.LEFT: "left", PP_ALIGN.CENTER: "center",
                     PP_ALIGN.RIGHT: "right", PP_ALIGN.JUSTIFY: "justify"}.get(para.alignment)
        for run in para.runs:
            if not first_size and run.font.size is not None:
                first_size = run.font.size.pt * 4 / 3
            if color is None and run.font.color and run.font.color.type is not None:
                try:
                    color = "#" + str(run.font.color.rgb)
                except Exception:  # noqa: BLE001
                    color = None
            if run.font.bold:
                bold = True
            break
        try:
            pPr = para._p.find(_qn("a:pPr"))
            if pPr is not None and (pPr.find(_qn("a:buChar")) is not None or pPr.find(_qn("a:buAutoNum")) is not None):
                bullet = True
        except Exception:  # noqa: BLE001
            pass
        if line_height is None and para.line_spacing is not None:
            try:
                line_height = round(float(para.line_spacing), 3)
            except (TypeError, ValueError):
                line_height = None
    while len(lines) > 1 and not lines[-1].strip():
        lines.pop()
    anchor = None
    try:
        from pptx.enum.text import MSO_ANCHOR
        anchor = {MSO_ANCHOR.TOP: "top", MSO_ANCHOR.MIDDLE: "middle", MSO_ANCHOR.BOTTOM: "bottom"}.get(tf.vertical_anchor)
    except Exception:  # noqa: BLE001
        anchor = None
    return {"text": "\n".join(lines), "fontSize": round(first_size) if first_size else 0,
            "color": color, "bold": bold, "align": align, "valign": anchor,
            "lineHeight": line_height, "bullet": bullet}


def _fill_of(shape) -> Dict[str, Any]:
    """(fill, fillType, gradient, opacity) for a python-pptx shape."""
    from pptx.oxml.ns import qn
    spPr = shape._element.spPr if hasattr(shape._element, "spPr") else None
    fill, fill_type, gradient, opacity = None, "solid", None, 1.0
    try:
        f = shape.fill
        if f.type is not None:
            if str(f.type).startswith("GRADIENT"):
                gradient = _gradient_of(spPr)
                if gradient:
                    fill_type = "gradient"
            elif f.type == 1 or str(f.type).startswith("SOLID"):  # MSO_FILL.SOLID
                try:
                    fill = "#" + str(f.fore_color.rgb)
                except Exception:  # noqa: BLE001 — theme colour
                    fill = None
    except Exception:  # noqa: BLE001
        pass
    if gradient is None:
        g = _gradient_of(spPr)
        if g:
            gradient, fill_type, fill = g, "gradient", None
    opacity = _alpha_of(spPr)
    return {"fill": fill, "fillType": fill_type, "gradient": gradient, "opacity": opacity}


def _line_of(shape) -> Dict[str, Any]:
    try:
        line = shape.line
        width = round((line.width.pt / 0.75) if line.width is not None else 0, 1)
        color = None
        try:
            color = "#" + str(line.color.rgb)
        except Exception:  # noqa: BLE001
            color = None
    except Exception:  # noqa: BLE001
        return {"stroke": None, "strokeWidth": 0, "arrow": False}
    arrow = False
    spPr = getattr(shape._element, "spPr", None)
    if spPr is not None:
        ln = spPr.find(_qn("a:ln"))
        if ln is not None and ln.find(_qn("a:tailEnd")) is not None:
            arrow = (ln.find(_qn("a:tailEnd")).get("type") or "none") != "none"
    if not color or width <= 0:
        return {"stroke": None, "strokeWidth": 0, "arrow": arrow}
    return {"stroke": color, "strokeWidth": max(1.0, width), "arrow": arrow}


def import_pptx(pptx_path: str, title: Optional[str] = None) -> Dict[str, Any]:
    """Read a .pptx into the figdeck document model."""
    try:
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise DeckError("python-pptx가 필요합니다: pip install python-pptx") from exc
    if not os.path.exists(pptx_path):
        raise DeckError(f".pptx 파일이 없습니다: {pptx_path}")

    prs = Presentation(pptx_path)
    width_emu, height_emu = prs.slide_width or 12192000, prs.slide_height or 6858000
    wide = (width_emu / height_emu) >= 1.4
    doc = create_doc(title or os.path.splitext(os.path.basename(pptx_path))[0],
                     "16:9" if wide else "4:3")
    px_per_emu = doc["slideW"] / width_emu
    doc["slides"] = []

    def element_from_shape(shape, offset=(0.0, 0.0)) -> Optional[Dict[str, Any]]:
        left = _emu_to_px(shape.left, px_per_emu) - offset[0]
        top = _emu_to_px(shape.top, px_per_emu) - offset[1]
        width = max(1.0, _emu_to_px(shape.width, px_per_emu))
        height = max(1.0, _emu_to_px(shape.height, px_per_emu))
        common = {"x": left, "y": top, "w": width, "h": height}

        if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
            try:
                blob = shape.image.blob
                mime = shape.image.content_type or "image/png"
            except Exception:  # noqa: BLE001
                return None
            return new_element("image", **common, src=f"data:{mime};base64," + base64.b64encode(blob).decode())

        if getattr(shape, "has_table", False) and shape.has_table:
            table = shape.table
            rows, cols = len(table.rows), len(table.columns)
            cells = []
            first_fill = None
            first_bold = False
            first_size = 0
            for r in range(rows):
                row = []
                for c in range(cols):
                    cell = table.cell(r, c)
                    info = _text_of_frame(cell.text_frame)
                    fill = None
                    try:
                        if cell.fill.type is not None and str(cell.fill.type).startswith("SOLID"):
                            fill = "#" + str(cell.fill.fore_color.rgb)
                    except Exception:  # noqa: BLE001
                        fill = None
                    if r == 0 and fill and not first_fill:
                        first_fill = fill
                    if r == 0 and info["bold"]:
                        first_bold = True
                    if not first_size and info["fontSize"]:
                        first_size = info["fontSize"]
                    row.append({"text": info["text"], "fill": fill, "color": info["color"],
                                "bold": info["bold"] or None, "align": info["align"]})
                cells.append(row)
            return new_element("table", **common, rows=rows, cols=cols, cells=cells,
                               fontSize=first_size or 18, headerRow=bool(first_fill or first_bold),
                               headerFill=first_fill or "#F1F3F9")

        if getattr(shape, "has_chart", False) and shape.has_chart:
            chart = shape.chart
            kind = CHART_KIND.get(str(chart.chart_type).split(" ")[0], "bar")
            labels: List[str] = []
            values: List[float] = []
            name = "시리즈 1"
            chart_title = ""
            try:
                plot = chart.plots[0]
                labels = [str(c) for c in plot.categories]
                series = plot.series[0]
                values = [float(v) for v in series.values if v is not None]
                name = series.name or name
            except Exception:  # noqa: BLE001
                pass
            if chart.has_title:
                try:
                    chart_title = chart.chart_title.text_frame.text
                except Exception:  # noqa: BLE001
                    chart_title = ""
            return new_element("chart", **common, chartType=kind, labels=labels, values=values,
                               seriesName=name, chartTitle=chart_title)

        if shape.shape_type == MSO_SHAPE_TYPE.LINE:
            line = _line_of(shape)
            el = new_element("line", **common, stroke=line["stroke"] or "#101828",
                             strokeWidth=line["strokeWidth"] or 2, arrow=line["arrow"])
            el["rotation"] = round(float(shape.rotation or 0), 2)
            return el

        if shape.has_text_frame and shape.text_frame.text.strip():
            info = _text_of_frame(shape.text_frame)
            fillinfo = _fill_of(shape)
            has_fill = bool(fillinfo["fill"] or fillinfo["gradient"])
            lineinfo = _line_of(shape)
            if has_fill:
                kind, preset = AUTO_SHAPE_MAP.get(_preset_name(shape), ("rect", "rect"))
                el_type = "ellipse" if kind == "ellipse" else "rect"
                el = new_element(el_type, **common,
                                 fill=fillinfo["fill"], fillType=fillinfo["fillType"],
                                 gradient=fillinfo["gradient"], opacity=fillinfo["opacity"],
                                 stroke=lineinfo["stroke"], strokeWidth=lineinfo["strokeWidth"])
                if el_type == "rect":
                    el["shape"] = preset
            else:
                el = new_element("text", **common, fill=None,
                                 stroke=lineinfo["stroke"], strokeWidth=lineinfo["strokeWidth"])
            el["text"] = info["text"]
            if info["fontSize"]:
                el["fontSize"] = info["fontSize"]
            if info["color"]:
                el["color"] = info["color"]
            if info["bold"]:
                el["fontWeight"] = 700
            if info["align"]:
                el["align"] = info["align"]
            if info["valign"]:
                el["valign"] = info["valign"]
            if info["lineHeight"]:
                el["lineHeight"] = info["lineHeight"]
            el["bullet"] = info["bullet"]
            el["rotation"] = round(float(shape.rotation or 0), 2)
            el["name"] = _shape_name(shape) or default_name(el)
            return el

        # plain autoshape without text
        fillinfo = _fill_of(shape)
        lineinfo = _line_of(shape)
        kind, preset = AUTO_SHAPE_MAP.get(_preset_name(shape), ("rect", "rect"))
        el = new_element(kind, **common,
                         fill=fillinfo["fill"], fillType=fillinfo["fillType"],
                         gradient=fillinfo["gradient"], opacity=fillinfo["opacity"],
                         stroke=lineinfo["stroke"], strokeWidth=lineinfo["strokeWidth"])
        if kind == "rect":
            el["shape"] = preset
            if _preset_name(shape) == "ROUNDED_RECTANGLE":
                el["radius"] = round(min(width, height) * 0.1667)
        el["rotation"] = round(float(shape.rotation or 0), 2)
        el["name"] = _shape_name(shape) or default_name(el)
        if el["fill"] is None and el["fillType"] != "gradient" and not el["stroke"]:
            return None
        return el

    def group_element(group, offset=(0.0, 0.0)) -> Optional[Dict[str, Any]]:
        from pptx.oxml.ns import qn
        gx = _emu_to_px(group.left, px_per_emu) - offset[0]
        gy = _emu_to_px(group.top, px_per_emu) - offset[1]
        gw = max(1.0, _emu_to_px(group.width, px_per_emu))
        gh = max(1.0, _emu_to_px(group.height, px_per_emu))
        children = []
        grpPr = group._element.grpSpPr
        xfrm = grpPr.find(qn("a:xfrm")) if grpPr is not None else None
        ext = xfrm.find(qn("a:ext")) if xfrm is not None else None
        chOff = xfrm.find(qn("a:chOff")) if xfrm is not None else None
        chExt = xfrm.find(qn("a:chExt")) if xfrm is not None else None
        ext_cx = int(ext.get("cx")) if ext is not None else int(group.width or 1)
        ext_cy = int(ext.get("cy")) if ext is not None else int(group.height or 1)
        ch_cx = int(chExt.get("cx")) if chExt is not None else ext_cx
        ch_cy = int(chExt.get("cy")) if chExt is not None else ext_cy
        off_x = int(chOff.get("x")) if chOff is not None else 0
        off_y = int(chOff.get("y")) if chOff is not None else 0
        sx = (ext_cx / ch_cx) if ch_cx else 1
        sy = (ext_cy / ch_cy) if ch_cy else 1
        for child in group.shapes:
            el = element_from_shape(child, offset=(0, 0))
            if not el:
                continue
            # child.left/top are in the group's child coordinate space
            cx = (child.left or 0) - off_x
            cy = (child.top or 0) - off_y
            el["x"] = round1(_emu_to_px((group.left or 0) + cx * sx, px_per_emu) - offset[0] - gx)
            el["y"] = round1(_emu_to_px((group.top or 0) + cy * sy, px_per_emu) - offset[1] - gy)
            el["w"] = round1(max(1, _emu_to_px((child.width or 1) * sx, px_per_emu)))
            el["h"] = round1(max(1, _emu_to_px((child.height or 1) * sy, px_per_emu)))
            children.append(el)
        el = new_element("group", x=gx, y=gy, w=gw, h=gh, children=children)
        el["rotation"] = round(float(getattr(group, "rotation", 0) or 0), 2)
        el["name"] = _shape_name(group) or f"그룹 ({len(children)})"
        if not children:
            return None
        return el

    for slide in prs.slides:
        slide_doc = blank_slide("")
        try:
            if slide.background.fill.type is not None and str(slide.background.fill.type).startswith("SOLID"):
                slide_doc["background"] = "#" + str(slide.background.fill.fore_color.rgb)
        except Exception:  # noqa: BLE001
            pass
        for shape in slide.shapes:
            if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
                el = group_element(shape)
            else:
                el = element_from_shape(shape)
            if el:
                slide_doc["elements"].append(el)
        try:
            if slide.has_notes_slide:
                slide_doc["notes"] = slide.notes_slide.notes_text_frame.text.strip()
        except Exception:  # noqa: BLE001
            slide_doc["notes"] = ""
        slide_doc["name"] = f"슬라이드 {len(doc['slides']) + 1}"
        doc["slides"].append(slide_doc)

    if not doc["slides"]:
        doc["slides"].append(blank_slide("슬라이드 1"))
    return normalize_doc(doc)


def _preset_name(shape) -> str:
    try:
        return str(shape.auto_shape_type).split(" ")[0]
    except Exception:  # noqa: BLE001
        return "RECTANGLE"


def _shape_name(shape) -> str:
    name = (getattr(shape, "name", "") or "").strip()
    if not name:
        return ""
    if re.fullmatch(r"[A-Za-z][A-Za-z0-9 .\-]*\s\d+", name):
        return ""
    if re.match(r"^(TextBox|Rectangle|Oval|AutoShape|Freeform|Chart|Table|Picture|Group|Placeholder)", name, re.I):
        return ""
    return name
