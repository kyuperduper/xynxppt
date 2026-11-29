#!/usr/bin/env python3
"""
XynxPPT MCP server — stdio transport.

Exposes the .figdeck.json deck model and native .pptx export/import as MCP tools,
so Claude Code, Cursor, or any MCP client can build and ship presentations.

    python3 local/mcp_server.py --root ./decks --deck deck.figdeck.json

Register (Claude Code):
    claude mcp add xynxppt -- python3 /path/to/local/mcp_server.py --root /path/to/decks

Protocol: JSON-RPC 2.0 over newline-delimited stdio (LSP-style Content-Length
frames are accepted too). Anything human-readable goes to stderr — stdout must
carry protocol messages only.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from typing import Any, Dict, List, Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from deck import (  # noqa: E402
    DeckError, DeckStore, add_element_to_slide, create_doc, doc_stats, export_pptx,
    import_pptx, new_element, normalize_doc,
)

SERVER_NAME = "xynxppt"
SERVER_VERSION = "2.1.0"
SUPPORTED_PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")

# ───────────────────────────── tool schemas ─────────────────────────────

DECK_PROP = {"type": "string", "description": "덱 파일 경로(.figdeck.json). 생략하면 서버 기본 덱을 씁니다."}
SLIDE_PROP = {"type": "integer", "minimum": 1, "description": "슬라이드 번호(1부터). 생략하면 마지막 슬라이드."}

TOOLS: List[Dict[str, Any]] = [
    {
        "name": "create_deck",
        "description": "새 덱(.figdeck.json)을 만들고 슬라이드 1장을 넣습니다. 같은 경로의 기존 덱은 덮어씁니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP,
                "title": {"type": "string", "description": "발표 제목"},
                "aspect": {"type": "string", "enum": ["16:9", "4:3"], "description": "슬라이드 비율 (기본 16:9)"},
            },
        },
    },
    {
        "name": "get_deck",
        "description": "덱의 구조(슬라이드·요소 목록, 통계)를 읽습니다.",
        "inputSchema": {"type": "object", "properties": {"deck": DECK_PROP}},
    },
    {
        "name": "add_slide",
        "description": "슬라이드를 추가합니다. layout으로 제목/본문 같은 기본 구성을 바로 넣을 수 있습니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP,
                "title": {"type": "string", "description": "슬라이드 이름"},
                "layout": {"type": "string", "enum": ["blank", "title", "title-body", "two-col"], "description": "기본 레이아웃"},
                "after": {"type": "integer", "minimum": 1, "description": "이 번호 뒤에 삽입 (생략하면 맨 뒤)"},
            },
        },
    },
    {
        "name": "add_text",
        "description": "텍스트 상자를 추가합니다. 줄바꿈은 \\n, 글머리표는 bullet=true.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP, "slide": SLIDE_PROP,
                "text": {"type": "string"},
                "x": {"type": "number"}, "y": {"type": "number"},
                "w": {"type": "number"}, "h": {"type": "number"},
                "font_size": {"type": "number", "description": "px 단위 (96dpi 기준, 32px = 24pt)"},
                "color": {"type": "string", "description": "#RRGGBB"},
                "bold": {"type": "boolean"},
                "align": {"type": "string", "enum": ["left", "center", "right", "justify"]},
                "valign": {"type": "string", "enum": ["top", "middle", "bottom"]},
                "bullet": {"type": "boolean"},
                "line_height": {"type": "number"},
                "name": {"type": "string"},
            },
            "required": ["text"],
        },
    },
    {
        "name": "add_shape",
        "description": "도형(사각형·둥근 사각형·원·삼각형·다이아몬드·별·오각형·육각형·선)을 추가합니다. 그라데이션과 투명도, 회전, 화살표를 지원합니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP, "slide": SLIDE_PROP,
                "shape": {"type": "string", "enum": ["rect", "roundRect", "ellipse", "triangle", "diamond", "star", "pentagon", "hexagon", "line"]},
                "x": {"type": "number"}, "y": {"type": "number"},
                "w": {"type": "number"}, "h": {"type": "number"},
                "fill": {"type": "string", "description": "#RRGGBB 또는 null"},
                "gradient_from": {"type": "string"}, "gradient_to": {"type": "string"},
                "gradient_angle": {"type": "number", "description": "CSS 각도 (0=위, 90=오른쪽)"},
                "stroke": {"type": "string"}, "stroke_width": {"type": "number"},
                "opacity": {"type": "number", "minimum": 0, "maximum": 1},
                "rotation": {"type": "number", "description": "도(degree)"},
                "radius": {"type": "number", "description": "둥근 모서리 px"},
                "text": {"type": "string", "description": "도형 안에 넣을 텍스트"},
                "font_size": {"type": "number"}, "text_color": {"type": "string"},
                "arrow": {"type": "boolean", "description": "선 끝 화살표"},
                "name": {"type": "string"},
            },
            "required": ["x", "y", "w", "h"],
        },
    },
    {
        "name": "add_table",
        "description": "네이티브 표를 추가합니다. data(행 배열) 또는 rows/cols를 줍니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP, "slide": SLIDE_PROP,
                "data": {"type": "array", "items": {"type": "array", "items": {"type": "string"}},
                          "description": "예: [[\"구분\",\"Q1\"],[\"매출\",\"120\"]]"},
                "rows": {"type": "integer", "minimum": 1}, "cols": {"type": "integer", "minimum": 1},
                "x": {"type": "number"}, "y": {"type": "number"},
                "w": {"type": "number"}, "h": {"type": "number"},
                "header": {"type": "boolean", "description": "첫 행을 머리글로 (기본 true)"},
                "font_size": {"type": "number"},
            },
        },
    },
    {
        "name": "add_chart",
        "description": "네이티브 차트(막대·꺾은선·원형)를 추가합니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP, "slide": SLIDE_PROP,
                "chart_type": {"type": "string", "enum": ["bar", "line", "pie"]},
                "labels": {"type": "array", "items": {"type": "string"}},
                "values": {"type": "array", "items": {"type": "number"}},
                "series_name": {"type": "string"},
                "title": {"type": "string", "description": "차트 제목"},
                "x": {"type": "number"}, "y": {"type": "number"},
                "w": {"type": "number"}, "h": {"type": "number"},
            },
            "required": ["values"],
        },
    },
    {
        "name": "set_notes",
        "description": "발표자 노트를 설정합니다(.pptx 노트 페이지로 내보내집니다).",
        "inputSchema": {
            "type": "object",
            "properties": {"deck": DECK_PROP, "slide": SLIDE_PROP, "text": {"type": "string"}},
            "required": ["text"],
        },
    },
    {
        "name": "update_element",
        "description": "요소를 ID로 찾아 속성을 바꿉니다(위치·크기·색·텍스트·투명도 등).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP, "slide": SLIDE_PROP,
                "element_id": {"type": "string"},
                "patch": {"type": "object", "description": "바꿀 속성만 (x, y, w, h, text, fill, opacity, rotation …)"},
            },
            "required": ["element_id", "patch"],
        },
    },
    {
        "name": "delete_element",
        "description": "요소를 삭제합니다.",
        "inputSchema": {
            "type": "object",
            "properties": {"deck": DECK_PROP, "slide": SLIDE_PROP, "element_id": {"type": "string"}},
            "required": ["element_id"],
        },
    },
    {
        "name": "import_pptx",
        "description": "기존 .pptx를 읽어 .figdeck.json 덱으로 저장합니다(텍스트·도형·표·차트·이미지·그룹·노트).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pptx_path": {"type": "string", "description": "가져올 .pptx 경로"},
                "deck": DECK_PROP,
                "title": {"type": "string", "description": "덱 제목 (생략하면 파일명)"},
            },
            "required": ["pptx_path"],
        },
    },
    {
        "name": "export_pptx",
        "description": "덱을 실제 편집 가능한 네이티브 .pptx로 내보냅니다.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "deck": DECK_PROP,
                "pptx_path": {"type": "string", "description": "출력 경로 (기본: 덱 이름.pptx)"},
            },
        },
    },
]

TOOL_NAMES = [t["name"] for t in TOOLS]


# ───────────────────────────── helpers ─────────────────────────────

def content_result(payload: Dict[str, Any], text: Optional[str] = None) -> Dict[str, Any]:
    return {
        "content": [{"type": "text", "text": text if text is not None else
                     json.dumps(payload, ensure_ascii=False, indent=2)}],
        "structuredContent": payload,
        "isError": False,
    }


def error_result(message: str) -> Dict[str, Any]:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def _num(value: Any, default: float = 0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _element_summary(el: Dict[str, Any]) -> Dict[str, Any]:
    out = {"id": el["id"], "type": el["type"], "name": el.get("name")}
    for key in ("x", "y", "w", "h", "rotation", "fill", "stroke", "opacity"):
        if el.get(key) not in (None, 0, 1):
            out[key] = el[key]
    if el.get("text"):
        out["text"] = el["text"][:120]
    if el["type"] == "table":
        out["rows"], out["cols"] = el.get("rows"), el.get("cols")
    if el["type"] == "chart":
        out["chartType"], out["values"] = el.get("chartType"), el.get("values")
    if el["type"] == "group":
        out["children"] = len(el.get("children") or [])
    if el["type"] == "image":
        out["src"] = (el.get("src") or "")[:48] + "…"
    return out


def _slide_summary(slide: Dict[str, Any], index: int) -> Dict[str, Any]:
    return {"index": index, "id": slide["id"], "name": slide.get("name"),
            "background": slide.get("background"),
            "notes": (slide.get("notes") or "")[:200],
            "elements": [_element_summary(el) for el in slide.get("elements") or []]}


# ───────────────────────────── tool dispatch ─────────────────────────────

class ToolRunner:
    def __init__(self, store: DeckStore):
        self.store = store

    # -- decks ----------------------------------------------------------
    def create_deck(self, args: Dict[str, Any]) -> Dict[str, Any]:
        doc = create_doc(str(args.get("title") or "Untitled deck"), args.get("aspect") or "16:9")
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "title": doc["title"], "aspect": doc["aspect"],
                "size": [doc["slideW"], doc["slideH"]], "slides": 1,
                "slide": _slide_summary(doc["slides"][0], 1)}

    def get_deck(self, args: Dict[str, Any]) -> Dict[str, Any]:
        doc = self.store.load(args.get("deck"))
        return {
            "deck": self.store.resolve(args.get("deck")),
            "title": doc["title"], "aspect": doc["aspect"],
            "size": [doc["slideW"], doc["slideH"]],
            "stats": doc_stats(doc),
            "slides": [_slide_summary(s, i + 1) for i, s in enumerate(doc["slides"])],
        }

    # -- slides ---------------------------------------------------------
    def add_slide(self, args: Dict[str, Any]) -> Dict[str, Any]:
        doc = self.store.load(args.get("deck"))
        from deck import blank_slide, new_element as mk

        layout = args.get("layout") or "blank"
        slide = blank_slide(args.get("title") or f"슬라이드 {len(doc['slides']) + 1}")
        W, H = doc["slideW"], doc["slideH"]
        if layout == "title":
            slide["background"] = "#0E1117"
            slide["elements"].append(mk("text", name="제목", x=W * 0.08, y=H * 0.3, w=W * 0.8, h=H * 0.2,
                                        text=args.get("title") or "발표 제목", fontSize=round(W * 0.05),
                                        fontWeight=700, color="#F5F7FF"))
            slide["elements"].append(mk("text", name="부제", x=W * 0.08, y=H * 0.56, w=W * 0.6, h=H * 0.1,
                                        text="부제목", fontSize=round(W * 0.021), color="#9AA4BA"))
        elif layout == "title-body":
            slide["elements"].append(mk("text", name="제목", x=W * 0.07, y=H * 0.09, w=W * 0.8, h=H * 0.12,
                                        text=args.get("title") or "제목", fontSize=round(W * 0.036),
                                        fontWeight=700, color="#101828"))
            slide["elements"].append(mk("text", name="본문", x=W * 0.07, y=H * 0.27, w=W * 0.78, h=H * 0.55,
                                        text="첫 번째 요점\n두 번째 요점", fontSize=round(W * 0.02),
                                        color="#3C4658", bullet=True, lineHeight=1.5))
        elif layout == "two-col":
            slide["elements"].append(mk("text", name="제목", x=W * 0.07, y=H * 0.08, w=W * 0.86, h=H * 0.11,
                                        text=args.get("title") or "2단 비교", fontSize=round(W * 0.034),
                                        fontWeight=700, color="#101828"))
            for i in range(2):
                x = W * (0.07 + i * 0.45)
                slide["elements"].append(mk("rect", name=f"패널 {i + 1}", x=x, y=H * 0.24, w=W * 0.41,
                                            h=H * 0.6, radius=18, fill="#EEF1FF" if i == 0 else "#E9F8F2"))
                slide["elements"].append(mk("text", name=f"항목 {i + 1}", x=x + W * 0.03, y=H * 0.29,
                                            w=W * 0.35, h=H * 0.09, text="현재" if i == 0 else "개선",
                                            fontSize=round(W * 0.026), fontWeight=700))
        after = args.get("after")
        if after is not None:
            if not isinstance(after, int) or after < 1 or after > len(doc["slides"]):
                raise DeckError(f"after 범위가 잘못됐습니다: {after}")
            doc["slides"].insert(after, slide)
            index = after + 1
        else:
            doc["slides"].append(slide)
            index = len(doc["slides"])
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": _slide_summary(slide, index), "slides": len(doc["slides"])}

    # -- elements -------------------------------------------------------
    def _element_args(self, args: Dict[str, Any], kind: str) -> Dict[str, Any]:
        patch: Dict[str, Any] = {
            "x": _num(args.get("x"), 100), "y": _num(args.get("y"), 100),
            "w": _num(args.get("w"), 420), "h": _num(args.get("h"), 140),
        }
        if args.get("name"):
            patch["name"] = str(args["name"])
        if args.get("rotation") is not None:
            patch["rotation"] = _num(args["rotation"])
        if args.get("opacity") is not None:
            patch["opacity"] = max(0.0, min(1.0, _num(args["opacity"], 1)))
        if args.get("fill") is not None:
            patch["fill"] = args["fill"]
        if args.get("stroke") is not None:
            patch["stroke"] = args["stroke"]
        if args.get("stroke_width") is not None:
            patch["strokeWidth"] = _num(args["stroke_width"])
        if args.get("arrow") is not None:
            patch["arrow"] = bool(args["arrow"])
        if args.get("gradient_from") or args.get("gradient_to") or args.get("gradient_angle") is not None:
            patch["fillType"] = "gradient"
            patch["gradient"] = {
                "from": args.get("gradient_from") or "#6E5BFF",
                "to": args.get("gradient_to") or "#2FBF8F",
                "angle": _num(args.get("gradient_angle"), 90),
            }
        if args.get("text") is not None:
            patch["text"] = str(args["text"])
        if args.get("font_size") is not None:
            patch["fontSize"] = _num(args["font_size"])
        if args.get("text_color"):
            patch["color"] = args["text_color"]
        return patch

    def add_text(self, args: Dict[str, Any]) -> Dict[str, Any]:
        text = args.get("text")
        if not isinstance(text, str) or not text.strip():
            raise DeckError("text가 필요합니다")
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        patch = self._element_args(args, "text")
        patch.update({"w": _num(args.get("w"), 520), "h": _num(args.get("h"), 90)})
        if args.get("bold") is not None:
            patch["fontWeight"] = 700 if args["bold"] else 400
        if args.get("align"):
            patch["align"] = args["align"]
        if args.get("valign"):
            patch["valign"] = args["valign"]
        if args.get("bullet") is not None:
            patch["bullet"] = bool(args["bullet"])
        if args.get("line_height") is not None:
            patch["lineHeight"] = _num(args["line_height"], 1.25)
        el = new_element("text", **patch)
        el["text"] = text
        if not el.get("name"):
            el["name"] = el["text"].split("\n")[0][:18] or "텍스트"
        slide["elements"].append(el)
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "element": _element_summary(el), "elements": len(slide["elements"])}

    def add_shape(self, args: Dict[str, Any]) -> Dict[str, Any]:
        shape = args.get("shape") or "rect"
        if shape not in ("rect", "roundRect", "ellipse", "triangle", "diamond", "star",
                         "pentagon", "hexagon", "line"):
            raise DeckError(f"지원하지 않는 도형입니다: {shape}")
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        patch = self._element_args(args, "rect")
        kind = "line" if shape == "line" else ("ellipse" if shape == "ellipse" else "rect")
        if kind == "rect":
            patch["shape"] = "rect" if shape == "roundRect" else shape
            if shape == "roundRect" and args.get("radius") is None:
                patch["radius"] = 18
        if args.get("radius") is not None and kind != "line":
            patch["radius"] = _num(args["radius"])
        if kind == "line":
            patch.setdefault("stroke", args.get("stroke") or "#101828")
            patch.setdefault("strokeWidth", _num(args.get("stroke_width"), 3))
        el = new_element(kind, **patch)
        slide["elements"].append(el)
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "element": _element_summary(el), "elements": len(slide["elements"])}

    def add_table(self, args: Dict[str, Any]) -> Dict[str, Any]:
        data = args.get("data")
        rows = args.get("rows")
        cols = args.get("cols")
        if isinstance(data, list) and data:
            rows = len(data)
            cols = max(len(r) for r in data)
        rows = int(rows or 3)
        cols = int(cols or 3)
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        patch = self._element_args(args, "table")
        el = new_element("table", **patch, rows=rows, cols=cols)
        if isinstance(data, list) and data:
            for r in range(rows):
                for c in range(cols):
                    value = data[r][c] if r < len(data) and c < len(data[r]) else ""
                    el["cells"][r][c]["text"] = "" if value is None else str(value)
        el["headerRow"] = bool(args.get("header", True))
        if args.get("font_size") is not None:
            el["fontSize"] = _num(args["font_size"], 18)
        el["name"] = args.get("name") or f"표 {rows}×{cols}"
        slide["elements"].append(el)
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "element": _element_summary(el), "elements": len(slide["elements"])}

    def add_chart(self, args: Dict[str, Any]) -> Dict[str, Any]:
        values = args.get("values")
        if not isinstance(values, list) or not values:
            raise DeckError("values 배열이 필요합니다")
        labels = args.get("labels") or [str(i + 1) for i in range(len(values))]
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        patch = self._element_args(args, "chart")
        el = new_element("chart", **patch,
                         chartType=args.get("chart_type") or "bar",
                         labels=[str(v) for v in labels],
                         values=[_num(v) for v in values],
                         seriesName=args.get("series_name") or "시리즈 1",
                         chartTitle=args.get("title") or "")
        el["w"] = _num(args.get("w"), 560)
        el["h"] = _num(args.get("h"), 340)
        el["name"] = args.get("name") or f"{el['chartType']} 차트"
        slide["elements"].append(el)
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "element": _element_summary(el), "elements": len(slide["elements"])}

    def set_notes(self, args: Dict[str, Any]) -> Dict[str, Any]:
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        slide["notes"] = str(args.get("text") or "")
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1, "notes": slide["notes"]}

    def update_element(self, args: Dict[str, Any]) -> Dict[str, Any]:
        element_id = args.get("element_id")
        patch = args.get("patch")
        if not isinstance(patch, dict) or not patch:
            raise DeckError("patch 객체가 필요합니다")
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        el = self.store.find_element(slide, element_id)
        allowed = {"x", "y", "w", "h", "rotation", "opacity", "fill", "fillType", "gradient",
                   "stroke", "strokeWidth", "radius", "shape", "text", "fontSize", "fontWeight",
                   "align", "valign", "color", "lineHeight", "letterSpacing", "bullet", "arrow",
                   "name", "visible", "flipX", "flipY", "chartType", "labels", "values",
                   "chartTitle", "seriesName", "showLegend", "src", "locked"}
        applied = {}
        for key, value in patch.items():
            if key not in allowed:
                continue
            el[key] = value
            applied[key] = value
        if not applied:
            raise DeckError(f"바꿀 수 있는 속성이 없습니다: {list(patch)}")
        if not el.get("name"):
            el["name"] = el.get("name") or ""
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "element": _element_summary(el), "updated": sorted(applied)}

    def delete_element(self, args: Dict[str, Any]) -> Dict[str, Any]:
        element_id = args.get("element_id")
        doc = self.store.load(args.get("deck"))
        slide = self.store.slide(doc, args.get("slide"))
        if not self.store.remove_element(slide, element_id):
            raise DeckError(f"요소를 찾지 못했습니다: {element_id}")
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "slide": doc["slides"].index(slide) + 1,
                "deleted": element_id, "elements": len(slide["elements"])}

    # -- pptx -----------------------------------------------------------
    def import_pptx(self, args: Dict[str, Any]) -> Dict[str, Any]:
        src = args.get("pptx_path")
        if not src:
            raise DeckError("pptx_path가 필요합니다")
        full = src if os.path.isabs(src) else os.path.join(self.store.root, src)
        doc = import_pptx(full, args.get("title"))
        path = self.store.save(doc, args.get("deck"))
        return {"deck": path, "source": full, "title": doc["title"], "aspect": doc["aspect"],
                "stats": doc_stats(doc), "slides": len(doc["slides"])}

    def export_pptx(self, args: Dict[str, Any]) -> Dict[str, Any]:
        doc = self.store.load(args.get("deck"))
        deck_path = self.store.resolve(args.get("deck"))
        out = args.get("pptx_path")
        if not out:
            base = os.path.splitext(os.path.basename(deck_path))[0].replace(".figdeck", "")
            out = os.path.join(os.path.dirname(deck_path), (base or "deck") + ".pptx")
        elif not os.path.isabs(out):
            out = os.path.join(self.store.root, out)
        result = export_pptx(doc, out)
        result["deck"] = deck_path
        return result

    # -- routing --------------------------------------------------------
    def call(self, name: str, args: Dict[str, Any]) -> Dict[str, Any]:
        if name not in TOOL_NAMES:
            raise KeyError(name)
        fn = getattr(self, name)
        return fn(args or {})


# ───────────────────────────── MCP protocol ─────────────────────────────

class MCPServer:
    def __init__(self, store: DeckStore):
        self.store = store
        self.runner = ToolRunner(store)
        self.tools = TOOLS

    # -- JSON-RPC -------------------------------------------------------
    def handle(self, msg: Any) -> Optional[Any]:
        if isinstance(msg, list):
            out = [r for r in (self.handle_one(m) for m in msg) if r is not None]
            return out or None
        return self.handle_one(msg)

    def handle_one(self, msg: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(msg, dict):
            return self._error(None, -32600, "Invalid Request")
        method = msg.get("method")
        msg_id = msg.get("id")
        is_notification = "id" not in msg
        if not method:
            if is_notification:
                return None
            return self._error(msg_id, -32600, "method가 없습니다")
        try:
            if method == "initialize":
                result = self._initialize(msg.get("params") or {})
            elif method in ("notifications/initialized", "initialized", "notifications/cancelled"):
                return None
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": self.tools}
            elif method == "tools/call":
                params = msg.get("params") or {}
                name = params.get("name")
                args = params.get("arguments") or {}
                if name not in TOOL_NAMES:
                    return self._error(msg_id, -32602, f"알 수 없는 도구입니다: {name}")
                try:
                    payload = self.runner.call(name, args)
                    result = content_result(payload)
                except DeckError as exc:
                    result = error_result(str(exc))
                except Exception as exc:  # noqa: BLE001 — report, don't kill the server
                    traceback.print_exc(file=sys.stderr)
                    result = error_result(f"도구 실행 실패: {exc}")
            elif method == "resources/list":
                result = {"resources": []}
            elif method == "prompts/list":
                result = {"prompts": []}
            else:
                return self._error(msg_id, -32601, f"지원하지 않는 메서드입니다: {method}")
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
            return self._error(msg_id, -32603, str(exc))
        if is_notification:
            return None
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}

    def _initialize(self, params: Dict[str, Any]) -> Dict[str, Any]:
        requested = params.get("protocolVersion")
        version = requested if requested in SUPPORTED_PROTOCOLS else SUPPORTED_PROTOCOLS[0]
        return {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION,
                           "title": "XynxPPT"},
            "instructions": (
                "XynxPPT 덱 도구. create_deck → add_slide/add_text/add_shape/add_table/add_chart → "
                "export_pptx 순서로 쓰면 편집 가능한 네이티브 .pptx가 나옵니다. "
                "좌표 단위는 px(1280×720 또는 960×720)입니다."
            ),
        }

    @staticmethod
    def _error(msg_id: Any, code: int, message: str) -> Dict[str, Any]:
        return {"jsonrpc": "2.0", "id": msg_id, "error": {"code": code, "message": message}}


# ───────────────────────────── stdio transport ─────────────────────────────

def _write(payload: Any) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def run_stdio(server: MCPServer) -> int:
    stream = sys.stdin.buffer
    while True:
        raw = stream.readline()
        if not raw:
            return 0
        text = raw.decode("utf-8", "replace").strip()
        if not text:
            continue
        if text.lower().startswith("content-length:"):
            try:
                length = int(text.split(":", 1)[1].strip())
            except ValueError:
                _write({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Content-Length 형식 오류"}})
                continue
            while True:                                  # consume remaining headers
                header = stream.readline()
                if header in (b"\r\n", b"\n", b""):
                    break
            text = stream.read(length).decode("utf-8", "replace")
        try:
            message = json.loads(text)
        except json.JSONDecodeError as exc:
            _write({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"JSON 파싱 실패: {exc}"}})
            continue
        response = server.handle(message)
        if response is not None:
            _write(response)


def build_store(args: argparse.Namespace) -> DeckStore:
    root = os.path.abspath(args.root or ".")
    return DeckStore(root, args.deck)


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="XynxPPT MCP server (stdio)")
    ap.add_argument("--root", default=".", help="덱 파일을 둘 디렉터리 (기본: 현재 경로)")
    ap.add_argument("--deck", default="deck.figdeck.json", help="기본 덱 파일 이름")
    ap.add_argument("--version", action="version", version=f"xynxppt-mcp {SERVER_VERSION}")
    args = ap.parse_args(argv)
    store = build_store(args)
    os.makedirs(store.root, exist_ok=True)
    print(f"xynxppt mcp (stdio) · root={store.root} · deck={os.path.basename(store.default_path)}",
          file=sys.stderr, flush=True)
    return run_stdio(MCPServer(store))


if __name__ == "__main__":
    sys.exit(main())
