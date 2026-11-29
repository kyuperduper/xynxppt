"""
figdeck — .pptx structural verifier.

Opens an exported file the way PowerPoint would (zip + OOXML) and checks that the
deck really contains native, editable objects — not pictures of slides.

Usage:
    python3 tests/verify_pptx.py <file.pptx> [--slides N] [--text "문자열"] [--aspect 16:9|4:3]
                                 [--json out.json]
"""
import argparse
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
}
EMU_PER_INCH = 914400
EMU_16_9 = (12192000, 6858000)     # 13.333in x 7.5in
EMU_4_3 = (9144000, 6858000)       # 10in x 7.5in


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
            expect_pictures=0, expect_shapes_min=1):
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
    backgrounds = []
    by_slide = []
    for idx, name in enumerate(slide_names):
        root = ET.fromstring(z.read(name))
        ts = [t.text or "" for t in root.iter("{%s}t" % NS["a"])]
        sps = list(root.iter("{%s}sp" % NS["p"]))
        pics_here = list(root.iter("{%s}pic" % NS["p"]))
        texts.extend(ts)
        shapes += len(sps)
        bg = root.find(".//p:bg//a:srgbClr", NS)
        backgrounds.append(bg.get("val") if bg is not None else None)
        pics += len(pics_here)
        line_here = 0
        for sp in sps:
            geom = sp.find(".//a:prstGeom", NS)
            if geom is not None and geom.get("prst") == "line":
                line_here += 1
        lines += line_here
        by_slide.append({"slide": idx + 1, "text_nodes": len(ts), "shapes": len(sps),
                         "pictures": len(pics_here), "lines": line_here,
                         "text": " | ".join(t for t in ts if t)[:160]})

    metrics.update({"text_nodes": len(texts), "shapes": shapes, "pictures": pics,
                    "lines": lines, "backgrounds": backgrounds, "per_slide": by_slide})

    res.check("네이티브 도형(<p:sp>) 존재", shapes >= expect_shapes_min, f"{shapes}개")
    res.check("<a:t> 텍스트 노드 존재", len(texts) > 0, f"{len(texts)}개")
    if expect_pictures:
        res.check("이미지가 <p:pic>로 들어감", pics >= expect_pictures, f"{pics}개")

    joined = "\n".join(texts)
    for t in (expect_texts or []):
        res.check(f'텍스트 "{t}"', t in joined, "")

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
        res.check("python-pptx 도형 수 일치", shapes_total == shapes + pics,
                  f"{shapes_total} vs xml {shapes} shapes + {pics} pictures")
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
    for si, slide in enumerate(prs.slides, start=1):
        for sh in slide.shapes:
            rows.append({
                "slide": si, "name": sh.name, "type": str(sh.shape_type),
                "x": round(Emu(sh.left).inches, 3) if sh.left is not None else None,
                "y": round(Emu(sh.top).inches, 3) if sh.top is not None else None,
                "w": round(Emu(sh.width).inches, 3) if sh.width is not None else None,
                "h": round(Emu(sh.height).inches, 3) if sh.height is not None else None,
                "rotation": round(sh.rotation, 2),
                "text": sh.text_frame.text.replace("\n", " / ")[:40] if sh.has_text_frame else "",
            })
            if len(rows) >= limit:
                return rows
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--slides", type=int, default=None)
    ap.add_argument("--text", action="append", default=[])
    ap.add_argument("--aspect", default="16:9", choices=["16:9", "4:3"])
    ap.add_argument("--pictures", type=int, default=0)
    ap.add_argument("--json", default=None)
    args = ap.parse_args()

    res, metrics = inspect(args.file, expect_slides=args.slides, expect_texts=args.text,
                           expect_aspect=args.aspect, expect_pictures=args.pictures)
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
