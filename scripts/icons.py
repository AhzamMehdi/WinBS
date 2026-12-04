"""Draws the WinBS logo and writes every icon file the app uses.

    python scripts/icons.py

Needs Windows with Chrome or Edge (to rasterise the SVGs), Python 3 with Pillow and
fontTools, and the Segoe UI Variable font. Writes:

    src-tauri/icons/   winbs.svg (master), icon.ico, icon.icns and the PNGs tauri.conf.json lists
    public/            icon-48/60/72/96.png for the About dialog
    docs/brand/        winbs-lockup.svg and winbs-lockup-dark.svg (icon and name)

The mark is a drive whose lid is a treemap, coloured with the treemap's file-type colours
(documents blue, pictures orange, video purple, code green, audio pink; see src/index.css).
Every size is drawn on its own pixel grid so edges stay sharp; 16, 20, 24 and 32 px are
placed by hand.
"""
import colorsys, io, pathlib, struct, subprocess, tempfile

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent

C = dict(blue="#1a78ff", orange="#fc7d07", purple="#aa50d9", green="#11b500", pink="#fa3fad")
LED = "#4cc2ff"
OUTLINE_LID, OUTLINE_FRONT = "#7e848c", "#3d4248"
LID, FRONT = "#ffffff", "#666c74"


def shade(hex_, dl):
    r, g, b = (int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    r, g, b = colorsys.hls_to_rgb(h, max(0, min(1, l + dl)), s)
    return "#%02x%02x%02x" % tuple(round(v * 255) for v in (r, g, b))


def num(v):
    return f"{v:g}"


def svg(n, body, defs=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{n}" height="{n}" viewBox="0 0 {n} {n}">'
            f'<defs>{defs}</defs>{body}</svg>\n')


# --------------------------------------------------------------------------- small sizes
# body (x, y, w, h, corner radius) includes the 1 px outline; front is the first row of the
# front panel; tiles and LED are in whole pixels.
SMALL = {
    16: dict(body=(0, 1, 16, 14, 2), front=11, led=(12, 12, 2, 1),
             tiles=[("blue", 2, 3, 5, 7), ("orange", 8, 3, 6, 3), ("purple", 8, 7, 3, 3), ("green", 12, 7, 2, 3)]),
    20: dict(body=(1, 2, 18, 16, 2.5), front=14, led=(14, 15, 3, 1),
             tiles=[("blue", 3, 4, 6, 9), ("orange", 10, 4, 7, 4), ("purple", 10, 9, 3, 4), ("green", 14, 9, 3, 4)]),
    24: dict(body=(1, 2, 22, 20, 3), front=17, led=(17, 18, 4, 2),
             tiles=[("blue", 3, 4, 8, 12), ("orange", 12, 4, 9, 6), ("purple", 12, 11, 4, 5), ("green", 17, 11, 4, 5)]),
    32: dict(body=(1, 3, 30, 26, 4), front=23, led=(23, 25, 5, 2),
             tiles=[("blue", 4, 6, 11, 15), ("orange", 16, 6, 12, 7), ("purple", 16, 14, 6, 7),
                    ("green", 23, 14, 5, 4), ("pink", 23, 19, 5, 2)]),
}


def small(n):
    s = SMALL[n]
    x, y, w, h, r = s["body"]
    fr = s["front"]
    b = [
        f'<clipPath id="o"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}"/></clipPath>'
        f'<clipPath id="i"><rect x="{x + 1}" y="{y + 1}" width="{w - 2}" height="{h - 2}" rx="{max(r - 1, .5)}"/></clipPath>',
        f'<g clip-path="url(#o)"><rect x="{x}" y="{y}" width="{w}" height="{fr - y}" fill="{OUTLINE_LID}"/>'
        f'<rect x="{x}" y="{fr}" width="{w}" height="{y + h - fr}" fill="{OUTLINE_FRONT}"/></g>',
        f'<g clip-path="url(#i)"><rect x="{x}" y="{y}" width="{w}" height="{fr - y}" fill="{LID}"/>'
        f'<rect x="{x}" y="{fr}" width="{w}" height="{y + h - fr}" fill="{FRONT}"/></g>',
    ]
    for c, tx, ty, tw, th in s["tiles"]:
        b.append(f'<rect x="{tx}" y="{ty}" width="{tw}" height="{th}" fill="{C[c]}"/>')
    lx, ly, lw, lh = s["led"]
    b.append(f'<rect x="{lx}" y="{ly}" width="{lw}" height="{lh}" rx="{lh / 2 if lh > 1 else 0}" fill="{LED}"/>')
    return svg(n, "".join(b))


# --------------------------------------------------------------------------- any size
def icon(n):
    """The icon on an n-pixel grid. Proportions come from the 256 px master."""
    if n in SMALL:
        return small(n)
    k = n / 256
    R = lambda v: round(v * k)
    # body x 16-240, y 28-228; the front panel starts at 196
    bx0, bx1, by0, by1, fy = R(16), n - R(16), R(28), R(228), R(196)
    br = 24 * k
    # treemap inside the lid: inset 14, gap 8
    g = max(1, R(8))
    ins = max(2, R(14))
    x0, x1, y0, y1 = bx0 + ins, bx1 - ins, by0 + ins, fy - ins
    xa = x0 + round((x1 - x0 - g) * .489)            # documents | the rest
    ya = y0 + round((y1 - y0 - g) * .485)            # pictures / the rest
    xb = xa + g + round((x1 - xa - 2 * g) * .545)    # video | code and audio
    yb = ya + g + round((y1 - ya - 2 * g) * .6)      # code / audio
    tiles = [("blue", x0, y0, xa, y1), ("orange", xa + g, y0, x1, ya), ("purple", xa + g, ya + g, xb, y1)]
    if y1 - (yb + g) >= 2:
        tiles += [("green", xb + g, ya + g, x1, yb), ("pink", xb + g, yb + g, x1, y1)]
    else:
        tiles += [("green", xb + g, ya + g, x1, y1)]
    tr = max(.5, round(6 * k * 2) / 2)
    # activity light, right-aligned with the treemap, centred in the front panel
    lw, lh = max(3, R(24)), max(1, R(8))
    lx, ly = x1 - R(4) - lw, round((fy + by1) / 2 - lh / 2)

    sw = 1.5 * k if n >= 170 else 1                  # outline width
    oa = .22 if n >= 96 else .3 if n >= 48 else .4    # outline opacity
    fx = n >= 48                                      # shadow and highlights

    defs = "".join(
        f'<linearGradient id="t-{c}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{shade(C[c], .08)}"/>'
        f'<stop offset="1" stop-color="{shade(C[c], -.06)}"/></linearGradient>' for c, *_ in tiles)
    defs += (
        '<linearGradient id="lid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/>'
        '<stop offset="1" stop-color="#e9ebee"/></linearGradient>'
        '<linearGradient id="front" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7d838c"/>'
        '<stop offset="1" stop-color="#555a62"/></linearGradient>'
        f'<clipPath id="body"><rect x="{bx0}" y="{by0}" width="{bx1 - bx0}" height="{by1 - by0}" rx="{num(br)}"/></clipPath>')
    if fx:
        defs += ('<filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">'
                 f'<feDropShadow dx="0" dy="{num(6 * k)}" stdDeviation="{num(6 * k)}" flood-color="#000" flood-opacity=".22"/>'
                 f'<feDropShadow dx="0" dy="{num(max(.5, k))}" stdDeviation="{num(max(.5, 1.2 * k))}" flood-color="#000" flood-opacity=".16"/>'
                 '</filter>')
    b = [f'<rect x="{bx0}" y="{by0}" width="{bx1 - bx0}" height="{by1 - by0}" rx="{num(br)}" fill="url(#front)"'
         + (' filter="url(#shadow)"/>' if fx else '/>'),
         f'<g clip-path="url(#body)"><rect x="{bx0}" y="{by0}" width="{bx1 - bx0}" height="{fy - by0}" fill="url(#lid)"/>'
         + (f'<rect x="{bx0}" y="{fy}" width="{bx1 - bx0}" height="{num(max(1, 2 * k))}" fill="#fff" fill-opacity=".22"/>' if fx else '')
         + '</g>']
    for c, ax, ay, zx, zy in tiles:
        b.append(f'<rect x="{ax}" y="{ay}" width="{zx - ax}" height="{zy - ay}" rx="{num(tr)}" fill="url(#t-{c})"/>')
        if n >= 64:
            hw = max(1, 1.5 * k)
            b.append(f'<rect x="{num(ax + hw / 2)}" y="{num(ay + hw / 2)}" width="{num(zx - ax - hw)}" height="{num(zy - ay - hw)}" '
                     f'rx="{num(max(0, tr - hw / 2))}" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="{num(hw)}"/>')
    b.append(f'<rect x="{lx}" y="{ly}" width="{lw}" height="{lh}" rx="{num(lh / 2)}" fill="{LED}"/>')
    b.append(f'<rect x="{num(bx0 + sw / 2)}" y="{num(by0 + sw / 2)}" width="{num(bx1 - bx0 - sw)}" height="{num(by1 - by0 - sw)}" '
             f'rx="{num(br - sw / 2)}" fill="none" stroke="#000" stroke-opacity="{oa}" stroke-width="{num(sw)}"/>')
    return svg(n, "".join(b), defs)


# --------------------------------------------------------------------------- lockup
FONT = pathlib.Path(r"C:\Windows\Fonts\SegUIVar.ttf")


def wordmark(text="WinBS"):
    """The name in Segoe UI Variable Display Semibold, as one SVG path in font units."""
    from fontTools.ttLib import TTFont
    from fontTools.varLib.instancer import instantiateVariableFont
    from fontTools.pens.svgPathPen import SVGPathPen
    from fontTools.pens.transformPen import TransformPen
    from fontTools.pens.boundsPen import BoundsPen

    src = TTFont(FONT)
    del src["GPOS"]  # the instancer cannot rebuild this font's GPOS; the name has no kerned pairs
    f = instantiateVariableFont(src, {"wght": 600, "opsz": 36})
    cmap, gs, hmtx = f.getBestCmap(), f.getGlyphSet(), f["hmtx"]
    names = [cmap[ord(ch)] for ch in text]
    d, x = [], 0
    for gname in names:
        pen = SVGPathPen(gs)
        gs[gname].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
        d.append(pen.getCommands())
        x += hmtx[gname][0]
    first, last = BoundsPen(gs), BoundsPen(gs)
    gs[names[0]].draw(first)
    gs[names[-1]].draw(last)
    ink_right = x - hmtx[names[-1]][0] + last.bounds[2]
    return " ".join(d), f["OS/2"].sCapHeight, first.bounds[0], ink_right


def lockup(text_fill):
    d, cap, ink_left, ink_right = wordmark()
    s = 92 / cap                    # cap height is 46% of the drive's 200 px body
    tx = 240 + 30 - ink_left * s    # 30 px after the drive's right edge
    ty = 128 + cap * s / 2          # caps centred on the drive body
    w = round(tx + ink_right * s + 16)
    mark = icon(256).replace("<svg ", '<svg x="0" y="0" ', 1).strip()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="256" viewBox="0 0 {w} 256">'
            f'<title>WinBS</title>{mark}'
            f'<path transform="translate({tx:.2f} {ty:.2f}) scale({s:.5f})" fill="{text_fill}" d="{d}"/></svg>\n')


# --------------------------------------------------------------------------- rendering
def browser():
    for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe",
              r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"):
        if pathlib.Path(p).exists():
            return p
    raise SystemExit("Chrome or Edge is needed to rasterise the icons.")


def render(sizes):
    """Rasterise icon(n) for each size at 1 device pixel per CSS pixel; returns {n: Image}."""
    sizes = sorted(set(sizes), reverse=True)
    width, gap = 2200, 8
    pos, x, y, row_h = {}, 0, 0, 0
    for n in sizes:                 # shelf packing
        if x + n > width:
            x, y, row_h = 0, y + row_h + gap, 0
        pos[n] = (x, y)
        x, row_h = x + n + gap, max(row_h, n)
    height = y + row_h
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        tmp = pathlib.Path(tmp)
        imgs = []
        for n in sizes:
            (tmp / f"{n}.svg").write_text(icon(n), encoding="utf-8")
            imgs.append(f'<img src="{n}.svg" style="position:absolute;left:{pos[n][0]}px;top:{pos[n][1]}px;'
                        f'width:{n}px;height:{n}px">')
        (tmp / "page.html").write_text(f'<!doctype html><body style="margin:0">{"".join(imgs)}</body>')
        shot = tmp / "shot.png"
        subprocess.run([browser(), "--headless=new", "--disable-gpu", "--hide-scrollbars",
                        "--force-device-scale-factor=1", "--default-background-color=00000000",
                        f"--user-data-dir={tmp / 'profile'}", f"--window-size={width},{height}",
                        f"--screenshot={shot}", (tmp / "page.html").as_uri()],
                       check=True, capture_output=True, timeout=120)
        sheet = Image.open(shot).convert("RGBA")
        out = {n: sheet.crop((x, y, x + n, y + n)) for n, (x, y) in pos.items()}
    if out[sizes[0]].getpixel((0, 0))[3] != 0:
        raise SystemExit("The browser did not render a transparent background.")
    return out


def png_bytes(im):
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def write_ico(path, images):
    """ICO with one PNG-compressed frame per size, smallest first."""
    frames = [(n, png_bytes(images[n])) for n in sorted(images)]
    head = struct.pack("<HHH", 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries, data = b"", b""
    for n, blob in frames:
        entries += struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(blob), offset + len(data))
        data += blob
    path.write_bytes(head + entries + data)


# --------------------------------------------------------------------------- main
ICO = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]
ICNS = [16, 32, 64, 128, 256, 512, 1024]
PNGS = {"32x32.png": 32, "64x64.png": 64, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512,
        "Square30x30Logo.png": 30, "Square44x44Logo.png": 44, "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89, "Square107x107Logo.png": 107, "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150, "Square284x284Logo.png": 284, "Square310x310Logo.png": 310,
        "StoreLogo.png": 50}
ABOUT = [48, 60, 72, 96]  # 48 px at 100, 125, 150 and 200% scaling


def main():
    icons, public, brand = ROOT / "src-tauri" / "icons", ROOT / "public", ROOT / "docs" / "brand"
    brand.mkdir(parents=True, exist_ok=True)
    im = render(ICO + ICNS + list(PNGS.values()) + ABOUT)

    (icons / "winbs.svg").write_text(icon(256), encoding="utf-8")
    write_ico(icons / "icon.ico", {n: im[n] for n in ICO})
    im[1024].save(icons / "icon.icns", append_images=[im[n] for n in ICNS if n != 1024])
    for name, n in PNGS.items():
        im[n].save(icons / name, optimize=True)
    for n in ABOUT:
        im[n].save(public / f"icon-{n}.png", optimize=True)
    if FONT.exists():
        (brand / "winbs-lockup.svg").write_text(lockup("#1a1a1a"), encoding="utf-8")
        (brand / "winbs-lockup-dark.svg").write_text(lockup("#ffffff"), encoding="utf-8")
    else:
        print("Segoe UI Variable not found; the lockups were not rebuilt.")
    print("Icons written.")


if __name__ == "__main__":
    main()
