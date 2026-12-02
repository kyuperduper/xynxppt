"""
XynxPPT 슬라이드 자료함 — 로컬 폴더의 .pptx 를 슬라이드 단위로 색인한다.

브리지(local/server.py)가 이 모듈을 써서 다음 라우트를 제공합니다.
    POST /library/scan    폴더를 다시 스캔하고 색인 요약을 돌려준다
    GET  /library/search  q · tag · table · chart 로 검색
    POST /library/slide   {file, index} → 그 슬라이드를 문서 JSON 으로 돌려준다

색인 항목(웹 자료함과 같은 모양):
    id, sourceFile, fileName, slideIndex, title, searchText, hasTable, hasChart,
    modifiedAt, tag, groupKey, deckTitle, slideW, slideH

원본 슬라이드 본문은 색인에 담지 않습니다(폴더가 커도 가볍게). 삽입할 때만 다시 읽어
해당 슬라이드의 JSON 을 만들어 줍니다.
"""
from __future__ import annotations

import hashlib
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from deck import import_pptx, normalize_doc, DeckError

MAX_SLIDES_PER_FILE = 400


def _key(value: Any) -> str:
    """한글 공백 무시 매칭용 — 소문자 + 공백 제거."""
    return re.sub(r"\s+", "", str(value or "")).lower()


def _group_key(title: str, slide_name: str, search_key: str) -> str:
    base = _key(title)[:80] or _key(slide_name)[:80] or _key(search_key)[:80]
    return "g" + hashlib.sha1(base.encode("utf-8")).hexdigest()[:10]


def _text_of_slide(slide: Dict[str, Any]) -> Dict[str, Any]:
    parts: List[str] = []
    info: Dict[str, Any] = {"hasTable": False, "hasChart": False, "title": ""}

    def walk(el: Dict[str, Any], depth: int) -> None:
        if not isinstance(el, dict) or el.get("visible") is False:
            return
        kind = el.get("type")
        if kind == "table":
            info["hasTable"] = True
            for row in el.get("cells") or []:
                for cell in row or []:
                    if isinstance(cell, dict) and cell.get("text"):
                        parts.append(str(cell["text"]))
        if kind == "chart":
            info["hasChart"] = True
            if el.get("chartTitle"):
                parts.append(str(el["chartTitle"]))
            if el.get("seriesName"):
                parts.append(str(el["seriesName"]))
            for label in el.get("labels") or []:
                if label is not None:
                    parts.append(str(label))
            for value in el.get("values") or []:
                if value is not None:
                    parts.append(str(value))
        text = el.get("text")
        if kind != "group" and text and kind in ("text", "rect", "ellipse"):
            parts.append(str(text))
            if not info["title"] and depth == 0 and kind == "text":
                info["title"] = str(text).split("\n")[0].strip()[:60]
        for child in el.get("children") or []:
            walk(child, depth + 1)

    for el in slide.get("elements") or []:
        walk(el, 0)
    notes = slide.get("notes")
    if notes:
        parts.append(str(notes))
    info["searchText"] = "\n".join(parts)
    info["title"] = info["title"] or slide.get("name") or ""
    return info


class SlideLibrary:
    """--library-dir 폴더를 색인한다. mtime 이 그대로면 다시 읽지 않는다."""

    def __init__(self, directory: str = ""):
        self.directory = os.path.abspath(directory) if directory else ""
        self._cache: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
        self._last_scan = 0.0
        self.last_error = ""

    # ── 상태 ──────────────────────────────────────────────────────────
    @property
    def enabled(self) -> bool:
        return bool(self.directory) and os.path.isdir(self.directory)

    def info(self) -> Dict[str, Any]:
        return {
            "dir": self.directory,
            "enabled": self.enabled,
            "indexed": sum(len(v[1]) for v in self._cache.values()),
            "files": len(self._cache),
            "lastScan": self._last_scan,
            "error": self.last_error,
        }

    # ── 스캔 ──────────────────────────────────────────────────────────
    def _files(self) -> List[Tuple[str, str]]:
        out: List[Tuple[str, str]] = []
        if not self.enabled:
            return out
        for root, dirs, files in os.walk(self.directory):
            dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d != "opened")
            for name in sorted(files):
                if not name.lower().endswith(".pptx") or name.startswith("~$"):
                    continue
                path = os.path.join(root, name)
                rel = os.path.relpath(path, self.directory).replace(os.sep, "/")
                out.append((rel, path))
        return out

    def _index_file(self, rel: str, path: str) -> List[Dict[str, Any]]:
        try:
            mtime = os.path.getmtime(path)
        except OSError:
            return []
        cached = self._cache.get(rel)
        if cached and abs(cached[0] - mtime) < 0.001:
            return cached[1]
        name = os.path.basename(path)
        try:
            doc = normalize_doc(import_pptx(path, title=os.path.splitext(name)[0]))
        except Exception as exc:  # noqa: BLE001 — 깨진 파일은 건너뛴다
            self.last_error = f"{rel}: {exc}"
            self._cache.pop(rel, None)
            return []
        doc_id = hashlib.sha1(rel.encode("utf-8")).hexdigest()[:8]
        iso = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(mtime)) + "Z"
        rows: List[Dict[str, Any]] = []
        for i, slide in enumerate((doc.get("slides") or [])[:MAX_SLIDES_PER_FILE]):
            info = _text_of_slide(slide)
            rows.append({
                "id": f"libb_{doc_id}_{i}",
                "sourceFile": rel,
                "fileName": name,
                "slideIndex": i,
                "title": info["title"] or (f"슬라이드 {i + 1}"),
                "searchText": info["searchText"],
                "searchKey": _key(info["searchText"] + "\n" + info["title"]),
                "hasTable": info["hasTable"],
                "hasChart": info["hasChart"],
                "modifiedAt": iso,
                "mtime": mtime,
                "tag": "draft",
                "groupKey": _group_key(info["title"], slide.get("name") or "", info["searchText"]),
                "deckTitle": doc.get("title") or name,
                "slideW": doc.get("slideW") or 1280,
                "slideH": doc.get("slideH") or 720,
                "slideCount": len(doc.get("slides") or []),
                "bridge": True,
            })
        self._cache[rel] = (mtime, rows)
        return rows

    def scan(self, force: bool = False) -> List[Dict[str, Any]]:
        if not self.enabled:
            self.last_error = "라이브러리 폴더가 없습니다 — --library-dir 로 지정하세요"
            return []
        if force:
            self._cache.clear()
        entries: List[Dict[str, Any]] = []
        for rel, path in self._files():
            entries.extend(self._index_file(rel, path))
        self._last_scan = time.time()
        return entries

    # ── 검색 ──────────────────────────────────────────────────────────
    def search(self, query: str = "", tag: str = "", has_table: bool = False,
               has_chart: bool = False) -> List[Dict[str, Any]]:
        entries = self.scan()
        key = _key(query)
        out: List[Dict[str, Any]] = []
        for e in entries:
            if tag and tag != "all" and (e.get("tag") or "draft") != tag:
                continue
            if has_table and not e.get("hasTable"):
                continue
            if has_chart and not e.get("hasChart"):
                continue
            if key and key not in str(e.get("searchKey") or ""):
                continue
            out.append(e)
        out.sort(key=lambda e: str(e.get("modifiedAt") or ""), reverse=True)
        return out

    def groups(self, entries: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        by: Dict[str, Dict[str, Any]] = {}
        for e in entries:
            g = by.setdefault(e["groupKey"], {"groupKey": e["groupKey"], "versions": []})
            g["versions"].append(e)
        out = []
        for g in by.values():
            g["versions"].sort(key=lambda e: str(e.get("modifiedAt") or ""), reverse=True)
            g["primary"] = g["versions"][0]
            out.append(g)
        out.sort(key=lambda g: str(g["primary"].get("modifiedAt") or ""), reverse=True)
        return out

    # ── 삽입용 슬라이드 ───────────────────────────────────────────────
    def resolve(self, rel: str) -> str:
        """폴더 밖으로 나가는 경로를 막는다."""
        if not self.enabled:
            raise DeckError("라이브러리 폴더가 설정되지 않았습니다")
        clean = str(rel or "").replace("\\", "/").lstrip("/")
        path = os.path.abspath(os.path.join(self.directory, clean))
        if os.path.commonpath([path, self.directory]) != self.directory:
            raise DeckError("허용되지 않은 경로입니다")
        if not path.lower().endswith(".pptx") or not os.path.isfile(path):
            raise DeckError("파일을 찾을 수 없습니다")
        return path

    def slide(self, rel: str, index: int) -> Dict[str, Any]:
        path = self.resolve(rel)
        name = os.path.basename(path)
        doc = normalize_doc(import_pptx(path, title=os.path.splitext(name)[0]))
        slides = doc.get("slides") or []
        if index < 0 or index >= len(slides):
            raise DeckError(f"슬라이드 번호가 범위를 벗어났습니다: {index}")
        slide = slides[index]
        info = _text_of_slide(slide)
        return {
            "ok": True,
            "file": rel,
            "index": index,
            "title": info["title"] or slide.get("name") or f"슬라이드 {index + 1}",
            "slide": slide,
            "slideW": doc.get("slideW") or 1280,
            "slideH": doc.get("slideH") or 720,
            "deckTitle": doc.get("title") or name,
            "groupKey": _group_key(info["title"], slide.get("name") or "", info["searchText"]),
        }
