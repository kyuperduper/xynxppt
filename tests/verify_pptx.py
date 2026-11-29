"""
figdeck — .pptx structural verifier.

Opens an exported file the way PowerPoint would (zip + OOXML) and checks that the
deck really contains native, editable objects — not pictures of slides.

Usage:
    python3 tests/verify_pptx.py <file.pptx> [--slides N] [--text "문자열"] [--aspect 16:9|4:3]
                                 [--pictures N] [--tables N] [--charts N] [--groups N]
                                 [--notes "문자열"] [--json out.json]
"""
import argparse
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
EMU_PER_INCH = 914400
EMU_16_9 = (12192000, 6858000)     # 13.333in x 7.5in
EMU_4_3 = (9144000, 6858000)       # 10in x 7.5in

TOP_KINDS = {
    "sp": "{%s}sp" % NS["p"],
    "pic": "{%s}pic" % NS["p"],
    "graphicFrame": "{%s}graphicFrame" % NS["p"],
    "grpSp": "{%s}grpSp" % NS["p"],
    "cxnSp": "{%s}cxnSp" % NS["p"],
}


class Result:
    def __init__(self):
        self.checks = []

    def check(self, name, ok, detail=""):
        self.checks.append({"name": name, "ok": bool(ok), "detail": str(detail)})
        return ok

    @property
    def ok(self):
        return all(c["ok"] for c in self.checks)

    def failures(self):
        return [c for c in self.checks if not c["ok"]]

    def report(self):
        lines = []
        for c in self.checks:
            lines.append(f"  [{'OK ' if c['ok'] else 'FAIL'}] {c['name']}" + (f" — {c['detail']}" if c["detail"] else ""))
        return "\n".join(lines)


def inspect(path, expect_slides=None, expect_texts=None, expect_aspect="16:9",
            expect_pictures=0, expect_shapes_min=1, expect_tables=0, expect_charts=0,
            expect_groups=0, expect_notes=None, expect_gradients=0):
    res = Result()
    metrics = {}

    z = zipfile.ZipFile(path)
    names = z.namelist()
    res.check("zip 이 열린다", True, f"{len(names)} entries")

    slide_names = sorted(n for n in names if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    metrics["slides"] = len(slide_names)
    res.check("슬라이드 XML이 있다", len(slide_names) > 0, f"{len(slide_names)}장")
    if expect_slides is not None:
        res.check("슬라이드 수 일치", len(slide_names) == expect_slides,
                  f"expected {expect_slides}, got {len(slide_names)}")

    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    sld_sz = pres.find("p:sldSz", NS)
    cx = int(sld_sz.get("cx"))
    cy = int(sld_sz.get("cy"))
    metrics["slide_size_emu"] = [cx, cy]
    metrics["slide_size_inches"] = [round(cx / EMU_PER_INCH, 4), round(cy / EMU_PER_INCH, 4)]
    want = EMU_16_9 if expect_aspect == "16:9" else EMU_4_3
    res.check(f"슬라이드 크기 {expect_aspect}", (cx, cy) == want,
              f"{cx}x{cy} EMU ({metrics['slide_size_inches'][0]}x{metrics['slide_size_inches'][1]} in)")

    texts, shapes, pics, lines = [], 0, 0, 0
    tables = charts = groups = gradients = bullets = spaced = 0
    top_objects = 0
    backgrounds = []
    by_slide = []
    for idx, name in enumerate(slide_names):
        root = ET.fromstring(z.read(name))
        ts = [t.text or "" for t in root.iter("{%s}t" % NS["a"])]
        sps = list(root.iter("{%s}sp" % NS["p"]))
        pics_here = list(root.iter("{%s}pic" % NS["p"]))
        tbls_here = list(root.iter("{%s}tbl" % NS["a"]))
        charts_here = list(root.iter("{%s}chart" % NS["c"]))
        grps_here = list(root.iter("{%s}grpSp" % NS["p"]))
        grads_here = list(root.iter("{%s}gradFill" % NS["a"]))
        bullets_here = list(root.iter("{%s}buChar" % NS["a"]))
        spaced_here = [rp for rp in root.iter("{%s}rPr" % NS["a"]) if rp.get("spc") not in (None, "0")]

        spTree = root.find(".//{%s}spTree" % NS["p"])
        top_here = 0
        if spTree is not None:
            for child in list(spTree):
                if child.tag in TOP_KINDS.values():
                    top_here += 1

        texts.extend(ts)
        shapes += len(sps)
        pics += len(pics_here)
        tables += len(tbls_here)
        charts += len(charts_here)
        groups += len(grps_here)
        gradients += len(grads_here)
        bullets += len(bullets_here)
        spaced += len(spaced_here)
        top_objects += top_here

        bg = root.find(".//p:bg//a:srgbClr", NS)
        backgrounds.append(bg.get("val") if bg is not None else None)

        line_here = 0
        for sp in sps:
            geom = sp.find(".//a:prstGeom", NS)
            if geom is not None and geom.get("prst") == "line":
                line_here += 1
        lines += line_here
        by_slide.append({"slide": idx + 1, "text_nodes": len(ts), "shapes": len(sps),
                         "top_objects": top_here, "tables": len(tbls_here), "charts": len(charts_here),
                         "groups": len(grps_here), "pictures": len(pics_here), "lines": line_here,
                         "gradients": len(grads_here), "bullets": len(bullets_here),
                         "text": " | ".join(t for t in ts if t)[:160]})

    metrics.update({"text_nodes": len(texts), "shapes": shapes, "pictures": pics, "lines": lines,
                    "tables": tables, "charts": charts, "groups": groups, "gradients": gradients,
                    "bullets": bullets, "letter_spacing_runs": spaced,
                    "top_objects": top_objects,
                    "backgrounds": backgrounds, "per_slide": by_slide})

    res.check("네이티브 도형(<p:sp>) 존재", shapes >= expect_shapes_min, f"{shapes}개")
    res.check("<a:t> 텍스트 노드 존재", len(texts) > 0, f"{len(texts)}개")
    if expect_pictures:
        res.check("이미지가 <p:pic>로 들어감", pics >= expect_pictures, f"{pics}개")
    if expect_tables:
        res.check("표가 <a:tbl>로 들어감", tables >= expect_tables, f"{tables}개")
    if expect_charts:
        res.check("차트가 <c:chart>로 들어감", charts >= expect_charts, f"{charts}개")
    if expect_groups:
        res.check("그룹이 <p:grpSp>로 들어감", groups >= expect_groups, f"{groups}개")
    if expect_gradients:
        res.check("그라데이션 <a:gradFill>", gradients >= expect_gradients, f"{gradients}개")

    joined = "\n".join(texts)
    for t in (expect_texts or []):
        res.check(f'텍스트 "{t}"', t in joined, "")

    # notes pages
    notes_names = sorted(n for n in names if n.startswith("ppt/notesSlides/notesSlide") and n.endswith(".xml"))
    notes_text = []
    for n in notes_names:
        nroot = ET.fromstring(z.read(n))
        notes_text.append(" ".join(t.text or "" for t in nroot.iter("{%s}t" % NS["a"])))
    metrics["notes_slides"] = len(notes_names)
    metrics["notes_text"] = notes_text
    if expect_notes:
        res.check("발표자 노트 페이지(notesSlides)", len(notes_names) >= 1, f"{len(notes_names)}개")
        for t in expect_notes:
            res.check(f'노트 "{t}"', any(t in nt for nt in notes_text), "")

    # chart parts
    chart_parts = sorted(n for n in names if n.startswith("ppt/charts/chart") and n.endswith(".xml"))
    metrics["chart_parts"] = len(chart_parts)
    if expect_charts:
        has_cchart = any(b"<c:chart" in z.read(n) for n in chart_parts)
        res.check("<c:chartSpace>/<c:chart> 차트 파트", has_cchart, f"{len(chart_parts)} parts")

    # python-pptx — the same library path PowerPoint-compatible tooling uses
    try:
        from pptx import Presentation
        from pptx.util import Emu
        prs = Presentation(path)
        shapes_total = sum(len(s.shapes) for s in prs.slides)
        metrics["python_pptx_shapes"] = shapes_total
        metrics["python_pptx_texts"] = sum(
            1 for s in prs.slides for sh in s.shapes if sh.has_text_frame and sh.text_frame.text.strip())
        res.check("python-pptx로 열린다", True,
                  f"slides={len(prs.slides)}, width={Emu(prs.slide_width).inches:.3f}in")
        res.check("python-pptx 도형 수 일치", shapes_total == top_objects,
                  f"{shapes_total} vs xml top-level objects {top_objects}")
    except ImportError:
        res.check("python-pptx 사용 가능", False, "python-pptx not installed")
    except Exception as e:  # noqa: BLE001
        res.check("python-pptx로 열린다", False, str(e))

    return res, metrics


def shapes_table(path, limit=12):
    """Return (name, kind, x, y, w, h, rotation, text) rows via python-pptx."""
    from pptx import Presentation
    from pptx.util import Emu
    prs = Presentation(path)
    rows = []

    def walk(shapes, depth=0):
        for sh in shapes:
            rows.append({
                "slide": si, "name": ("  " * depth) + sh.name, "type": str(sh.shape_type),
                "x": round(Emu(sh.left).inches, 3) if sh.left is not None else None,
                "y": round(Emu(sh.top).inches, 3) if sh.top is not None else None,
                "w": round(Emu(sh.width).inches, 3) if sh.width is not None else None,
                "h": round(Emu(sh.height).inches, 3) if sh.height is not None else None,
                "rotation": round(sh.rotation, 2),
                "text": sh.text_frame.text.replace("\n", " / ")[:40] if sh.has_text_frame else "",
            })
            if len(rows) >= limit:
                return
            if sh.shape_type == 6:  # GROUP
                walk(sh.shapes, depth + 1)

    for si, slide in enumerate(prs.slides, start=1):
        walk(slide.shapes)
        if len(rows) >= limit:
            break
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--slides", type=int, default=None)
    ap.add_argument("--text", action="append", default=[])
    ap.add_argument("--aspect", default="16:9", choices=["16:9", "4:3"])
    ap.add_argument("--pictures", type=int, default=0)
    ap.add_argument("--tables", type=int, default=0)
    ap.add_argument("--charts", type=int, default=0)
    ap.add_argument("--groups", type=int, default=0)
    ap.add_argument("--gradients", type=int, default=0)
    ap.add_argument("--notes", action="append", default=[])
    ap.add_argument("--json", default=None)
    args = ap.parse_args()

    res, metrics = inspect(args.file, expect_slides=args.slides, expect_texts=args.text,
                           expect_aspect=args.aspect, expect_pictures=args.pictures,
                           expect_tables=args.tables, expect_charts=args.charts,
                           expect_groups=args.groups, expect_gradients=args.gradients,
                           expect_notes=args.notes)
    print(f"figdeck pptx 검증: {args.file}")
    print(res.report())
    print("metrics:", json.dumps({k: v for k, v in metrics.items() if k != "per_slide"}, ensure_ascii=False))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump({"ok": res.ok, "checks": res.checks, "metrics": metrics,
                       "shapes": shapes_table(args.file)}, f, ensure_ascii=False, indent=2)
    return 0 if res.ok else 1


if __name__ == "__main__":
    sys.exit(main())
