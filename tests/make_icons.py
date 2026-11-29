"""Generate the XynxPPT app icons (PWA) — plain PIL, no external assets."""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "web", "icons")

PURPLE = (110, 91, 255, 255)
PURPLE_LIGHT = (168, 85, 247, 255)
WHITE = (255, 255, 255, 255)
BG = (13, 15, 21, 255)


def rounded(size, pad, radius_ratio, fill, draw, box):
    draw.rounded_rectangle(box, radius=int(size * radius_ratio), fill=fill)


def make(size, maskable=False):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # background: rounded square (full bleed for maskable)
    radius = 0 if maskable else int(size * 0.22)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=BG)

    # subtle inner border
    if not maskable:
        d.rounded_rectangle([1, 1, size - 2, size - 2], radius=max(0, radius - 1),
                            outline=(38, 45, 61, 255), width=max(1, size // 128))

    # brand mark: two stacked frames (purple + white), inset for the safe area
    inset = size * (0.30 if maskable else 0.22)
    w = size - inset * 2
    tile = w * 0.5
    # purple tile
    d.rounded_rectangle([inset, inset, inset + tile * 1.28, inset + tile * 0.98],
                        radius=int(size * 0.055), fill=PURPLE)
    # white tile
    d.rounded_rectangle([inset + tile * 0.62, inset + tile * 0.62, inset + w, inset + tile * 1.55],
                        radius=int(size * 0.055), fill=WHITE)

    # accent dot (chart hint)
    r = size * 0.028
    cx, cy = inset + w * 0.86, inset + w * 0.86
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=PURPLE_LIGHT)
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    make(192).save(os.path.join(OUT, "icon-192.png"))
    make(512).save(os.path.join(OUT, "icon-512.png"))
    make(512, maskable=True).save(os.path.join(OUT, "icon-maskable-512.png"))
    with open(os.path.join(OUT, "icon.svg"), "w", encoding="utf-8") as f:
        f.write(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">'
            '<rect width="24" height="24" rx="5.5" fill="#0b0d12"/>'
            '<rect x="4.2" y="4.6" width="9.6" height="7.2" rx="1.4" fill="#6E5BFF"/>'
            '<rect x="9.8" y="10.4" width="10" height="7.6" rx="1.4" fill="#FFFFFF"/>'
            '<circle cx="19.1" cy="18.6" r="1.2" fill="#A855F7"/>'
            "</svg>"
        )
    print("icons →", OUT, sorted(os.listdir(OUT)))


if __name__ == "__main__":
    main()
