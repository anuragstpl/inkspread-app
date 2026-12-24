# Inkspread's icon: a comic page of three panels, inked, on paper cream.
import cairosvg

BG = "#f5f0e6"

def art(scale=1.0, mono=False):
    s = scale
    X = lambda v: 512 + (v - 512) * s
    W = lambda v: v * s
    ink = "#ffffff" if mono else "#17140f"
    y, b, p = ("#ffffff",) * 3 if mono else ("#ffcf33", "#2d4bff", "#ff5a8a")
    parts = [f'<rect x="{X(212)}" y="{X(172)}" width="{W(600)}" height="{W(680)}" rx="{W(56)}" fill="{ink}"/>']
    if mono:
        parts = [f'<rect x="{X(212)}" y="{X(172)}" width="{W(600)}" height="{W(680)}" rx="{W(56)}" fill="none" stroke="#fff" stroke-width="{W(40)}"/>']
    parts += [
        f'<rect x="{X(262)}" y="{X(222)}" width="{W(230)}" height="{W(580)}" rx="{W(22)}" fill="{y}"/>',
        f'<rect x="{X(532)}" y="{X(222)}" width="{W(230)}" height="{W(270)}" rx="{W(22)}" fill="{b}"/>',
        f'<rect x="{X(532)}" y="{X(532)}" width="{W(230)}" height="{W(270)}" rx="{W(22)}" fill="{p}"/>',
    ]
    if not mono:
        parts.append(f'<circle cx="{X(377)}" cy="{X(420)}" r="{W(70)}" fill="#17140f" opacity="0.9"/>')
        parts.append(f'<path d="M{X(560)} {X(452)} L{X(620)} {X(380)} L{X(670)} {X(420)} L{X(735)} {X(330)} L{X(735)} {X(462)} L{X(560)} {X(462)} Z" fill="#17140f" opacity="0.85"/>')
    return "".join(parts)

def svg(body, bg=None):
    bgr = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{bgr}{body}</svg>'

files = {
    "icon.svg": svg(art(1.0), BG),
    "icon-fg.svg": svg(art(0.72)),
    "icon-bg.svg": svg("", BG),
    "icon-mono.svg": svg(art(0.72, mono=True)),
}
for name, content in files.items():
    open(name, "w").write(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=name.replace(".svg", ".png"), output_width=1024, output_height=1024)
cairosvg.svg2png(bytestring=files["icon.svg"].encode(), write_to="play-icon-512.png", output_width=512, output_height=512)
print("ok")
