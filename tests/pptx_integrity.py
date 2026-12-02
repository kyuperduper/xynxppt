"""
figdeck — .pptx package integrity checker (OOXML 관계·Content_Types·슬라이드 순서).

`verify_pptx.py` 가 "내용이 네이티브 객체로 들어갔는가"를 본다면, 이 모듈은
"PowerPoint 가 수리 없이 열 수 있는 패키지인가"를 봅니다.

    - [Content_Types].xml 의 모든 Override 가 실제 파트를 가리키고,
      모든 파트가 Default(확장자) 또는 Override 로 형식이 정해져 있는가
    - 모든 .rels 의 내부 Target 이 실제 파트로 해석되는가 (끊어진 관계 없음)
    - ppt/presentation.xml 의 sldIdLst 순서·개수와 ppt/slides/slideN.xml 이 맞는가
    - sldMasterIdLst 의 r:id 가 실제 마스터 관계로 풀리는가
    - 각 슬라이드의 layout 관계가 살아 있는가
    - python-pptx 로 열리는가

사용:
    python3 tests/pptx_integrity.py <file.pptx>
"""
import posixpath
import sys
import zipfile
import xml.etree.ElementTree as ET

NS_P = "http://schemas.openxmlformats.org/presentationml/2006/main"
NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS_CT = "http://schemas.openxmlformats.org/package/2006/content-types"
NS_REL = "http://schemas.openxmlformats.org/package/2006/relationships"


def resolve(base_part, target):
    """관계 Target → 패키지 안 절대 경로 (POSIX)"""
    if target.startswith("http://") or target.startswith("https://"):
        return None
    if target.startswith("/"):
        return target.lstrip("/")
    base_dir = posixpath.dirname(base_part)
    return posixpath.normpath(posixpath.join(base_dir, target))


def rels_path_for(part):
    d = posixpath.dirname(part)
    return (d + "/" if d else "") + "_rels/" + posixpath.basename(part) + ".rels"


def read_rels(z, part):
    path = rels_path_for(part)
    if path not in z.namelist():
        return {}
    root = ET.fromstring(z.read(path))
    out = {}
    for rel in root.findall("{%s}Relationship" % NS_REL):
        out[rel.get("Id")] = {
            "type": rel.get("Type"), "target": rel.get("Target"),
            "mode": rel.get("TargetMode"),
        }
    return out


class Report:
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

    def text(self):
        return "\n".join(
            "  [%s] %s%s" % ("OK " if c["ok"] else "FAIL", c["name"],
                             (" — " + c["detail"]) if c["detail"] else "")
            for c in self.checks)


def check_package(path, expect_slides=None, expect_order=None, py_pptx=True):
    """expect_order: 슬라이드 순서를 확인할 문자열 목록 (각 슬라이드 XML 에 반드시 있어야 하는 문자열)"""
    r = Report()
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    parts = {n for n in names if not n.endswith("/")}

    # ── Content_Types ──
    ct = ET.fromstring(z.read("[Content_Types].xml"))
    defaults = {}
    overrides = {}
    for el in ct:
        tag = el.tag.split("}")[-1]
        if tag == "Default":
            defaults[el.get("Extension").lower()] = el.get("ContentType")
        elif tag == "Override":
            overrides[el.get("PartName")] = el.get("ContentType")

    ghost = sorted(p for p in overrides if p.lstrip("/") not in parts)
    r.check("Content_Types: 모든 Override 가 실제 파트를 가리킨다", not ghost,
            ", ".join(ghost[:5]))

    def ext(n):
        base = posixpath.basename(n)
        return base.rsplit(".", 1)[-1].lower() if "." in base else ""

    untyped = sorted(n for n in parts
                     if ("/" + n) not in overrides and ext(n) not in defaults)
    r.check("Content_Types: 모든 파트에 형식이 정해져 있다", not untyped,
            ", ".join(untyped[:5]))

    # ── 관계 ──
    broken = []
    for n in sorted(parts):
        if not n.endswith(".rels"):
            continue
        owner_dir = posixpath.dirname(posixpath.dirname(n))
        owner = posixpath.join(owner_dir, posixpath.basename(n)[:-5]) if owner_dir else posixpath.basename(n)[:-5]
        root = ET.fromstring(z.read(n))
        for rel in root.findall("{%s}Relationship" % NS_REL):
            if rel.get("TargetMode") == "External":
                continue
            target = resolve(owner, rel.get("Target"))
            if target and target not in parts:
                broken.append("%s → %s" % (n, rel.get("Target")))
    r.check("관계: 모든 내부 Target 이 실제 파트로 풀린다", not broken, "; ".join(broken[:5]))

    # ── presentation ──
    pres = ET.fromstring(z.read("ppt/presentation.xml"))
    pres_rels = read_rels(z, "ppt/presentation.xml")
    sld_ids = pres.findall("{%s}sldIdLst/{%s}sldId" % (NS_P, NS_P))
    slide_parts = []
    bad = []
    for sid in sld_ids:
        rid = sid.get("{%s}id" % NS_R)
        rel = pres_rels.get(rid)
        if not rel:
            bad.append(rid)
            continue
        slide_parts.append(resolve("ppt/presentation.xml", rel["target"]))
    r.check("presentation: sldIdLst 의 모든 r:id 가 슬라이드로 풀린다", not bad, str(bad))

    on_disk = sorted(n for n in parts if n.startswith("ppt/slides/slide") and n.endswith(".xml"))
    r.check("presentation: 등록된 슬라이드가 모두 존재한다",
            all(p in parts for p in slide_parts), str([p for p in slide_parts if p not in parts][:3]))
    r.check("슬라이드 수: sldIdLst == 실제 slide*.xml", len(slide_parts) == len(on_disk),
            "%d vs %d" % (len(slide_parts), len(on_disk)))
    if expect_slides is not None:
        r.check("슬라이드 수 기대값", len(slide_parts) == expect_slides,
                "expected %d, got %d" % (expect_slides, len(slide_parts)))

    # 마스터 등록
    mst_ids = pres.findall("{%s}sldMasterIdLst/{%s}sldMasterId" % (NS_P, NS_P))
    bad_m = []
    for m in mst_ids:
        rid = m.get("{%s}id" % NS_R)
        rel = pres_rels.get(rid)
        if not rel or resolve("ppt/presentation.xml", rel["target"]) not in parts:
            bad_m.append(rid)
    r.check("presentation: sldMasterIdLst 의 마스터가 모두 존재한다", not bad_m, str(bad_m))
    r.check("presentation: 마스터가 최소 1개 등록되어 있다", len(mst_ids) >= 1, str(len(mst_ids)))

    # 각 슬라이드 → 레이아웃
    no_layout = []
    layout_parts = set()
    for sp in slide_parts:
        rels = read_rels(z, sp)
        lay = [v for v in rels.values() if (v["type"] or "").endswith("/slideLayout")]
        if not lay:
            no_layout.append(sp)
            continue
        for v in lay:
            lp = resolve(sp, v["target"])
            if lp not in parts:
                no_layout.append(sp)
            else:
                layout_parts.add(lp)
    r.check("슬라이드: 모두 살아 있는 slideLayout 을 참조한다", not no_layout, ", ".join(no_layout[:4]))

    # 레이아웃 → 마스터
    orphan_layouts = []
    for lp in sorted(layout_parts):
        rels = read_rels(z, lp)
        mst = [resolve(lp, v["target"]) for v in rels.values() if (v["type"] or "").endswith("/slideMaster")]
        if not mst or any(m not in parts for m in mst):
            orphan_layouts.append(lp)
    r.check("레이아웃: 모두 slideMaster 로 이어진다", not orphan_layouts, ", ".join(orphan_layouts[:4]))

    if expect_order:
        texts = [z.read(p).decode("utf-8", "ignore") for p in slide_parts]
        wrong = []
        for i, needle in enumerate(expect_order):
            if i >= len(texts) or needle not in texts[i]:
                wrong.append("%d번째에 '%s' 없음" % (i + 1, needle))
        r.check("슬라이드 순서", not wrong, "; ".join(wrong))

    # ── XML 파싱 (모든 .xml 파트) ──
    broken_xml = []
    for n in sorted(parts):
        if not n.endswith(".xml") or n.startswith("docProps/thumb"):
            continue
        try:
            ET.fromstring(z.read(n))
        except ET.ParseError as exc:  # noqa: PERF203
            broken_xml.append("%s (%s)" % (n, exc))
    r.check("XML: 모든 .xml 파트가 파싱된다", not broken_xml, "; ".join(broken_xml[:4]))

    # ── python-pptx ──
    if py_pptx:
        try:
            from pptx import Presentation
            prs = Presentation(path)
            n = len(prs.slides._sldIdLst)
            r.check("python-pptx 로 열린다", True, "%d장" % n)
            if expect_slides is not None:
                r.check("python-pptx 슬라이드 수", n == expect_slides, "%d" % n)
        except Exception as exc:  # noqa: BLE001
            r.check("python-pptx 로 열린다", False, "%s: %s" % (type(exc).__name__, exc))

    return r


def main():
    path = sys.argv[1]
    rep = check_package(path)
    print(rep.text())
    return 0 if rep.ok else 1


if __name__ == "__main__":
    sys.exit(main())
