#!/usr/bin/env python3
"""Draws small original sample comics for the emulator test and the browser preview:
two CBZ files, one password-locked CBZ (password: orbit) and a PDF."""
import io, os, random, subprocess, zipfile
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples")
W, H = 900, 1350
INK = (23, 20, 15)
PAL = [(45, 75, 255), (255, 90, 138), (15, 124, 116), (255, 207, 51), (59, 54, 45), (232, 240, 255)]

def font(size):
    for f in ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"]:
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()

def balloon(d, box, text):
    x0, y0, x1, y1 = box
    d.rounded_rectangle(box, radius=28, fill="white", outline=INK, width=5)
    d.polygon([(x0 + 40, y1 - 4), (x0 + 70, y1 - 4), (x0 + 30, y1 + 40)], fill="white", outline=INK)
    d.line([(x0 + 42, y1 - 3), (x0 + 68, y1 - 3)], fill="white", width=6)
    d.multiline_text((x0 + 22, y0 + 18), text, fill=INK, font=font(30), spacing=6)

def page(title, n, total, seed, cover=False, issue=None, subtitle="SAMPLE COMIC"):
    rnd = random.Random(seed * 100 + n)
    im = Image.new("RGB", (W, H), (251, 248, 241))
    d = ImageDraw.Draw(im)
    if cover:
        bg = PAL[seed % len(PAL)]
        d.rectangle([0, 0, W, H], fill=bg)
        for y in range(0, H, 22):
            for x in range(0, W, 22):
                d.ellipse([x, y, x + 5, y + 5], fill=tuple(min(255, c + 40) for c in bg))
        art = PAL[(seed + 3) % len(PAL)]
        shape = (seed // len(PAL)) % 3
        if shape == 0:
            d.ellipse([W // 2 - 260, 330, W // 2 + 260, 850], fill=art, outline=INK, width=8)
        elif shape == 1:
            d.polygon([(90, 980), (360, 420), (560, 760), (690, 560), (860, 980)], fill=art, outline=INK, width=8)
            d.ellipse([620, 230, 760, 370], fill=(255, 245, 220), outline=INK, width=6)
        else:
            for i in range(6):
                d.arc([140 + i * 30, 300 + i * 30, 760 - i * 30, 920 - i * 30], 200, 340, fill=art if i % 2 == 0 else INK, width=26)
        d.rectangle([0, H - 300, W, H], fill=INK)
        size = 78
        while size > 40 and font(size).getlength(title.upper()) > W - 100:
            size -= 4
        d.text((50, H - 250), title.upper(), fill="white", font=font(size))
        sub = "ISSUE  " + str(issue if issue is not None else seed + 1) + (f"   ·   {subtitle}" if subtitle else "")
        d.text((54, H - 140), sub, fill=(220, 220, 220), font=font(32))
        return im
    rows = rnd.choice([[1, 2, 1], [2, 1, 2], [1, 1, 2]])
    gap, m = 22, 36
    y = m
    hs = [rnd.randint(300, 420) for _ in rows]
    scale = (H - 2 * m - gap * (len(rows) - 1)) / sum(hs)
    hs = [int(h * scale) for h in hs]
    k = 0
    for r, h in zip(rows, hs):
        x = m
        w = (W - 2 * m - gap * (r - 1)) // r
        for _ in range(r):
            c = PAL[(seed + n + k) % len(PAL)]
            d.rectangle([x, y, x + w, y + h], fill=c, outline=INK, width=7)
            # skyline or figures
            if k % 2 == 0:
                base = y + h - 8
                xx = x + 6
                while xx < x + w - 8:
                    bw = rnd.randint(40, 90)
                    bh = rnd.randint(40, int(h * 0.55))
                    d.rectangle([xx, base - bh, min(xx + bw, x + w - 8), base], fill=INK)
                    xx += bw + rnd.randint(4, 16)
            else:
                cx = x + w // 2 + rnd.randint(-40, 40)
                d.ellipse([cx - 55, y + h - 230, cx + 55, y + h - 120], fill=INK)
                d.rounded_rectangle([cx - 80, y + h - 130, cx + 80, y + h - 6], radius=40, fill=INK)
            if rnd.random() < 0.6 and w > 300:
                lines = rnd.choice(["We lost the\nsignal.", "Then we climb\nthe tower.", "Did you\nhear that?", "Not again!", "Hold on..."])
                balloon(d, (x + 24, y + 24, x + min(w - 24, 380), y + 140), lines)
            k += 1
            x += w + gap
        y += h + gap
    d.text((W - 120, H - 34), f"{n}/{total}", fill=(120, 110, 100), font=font(22))
    return im

def jpg(im):
    b = io.BytesIO()
    im.save(b, "JPEG", quality=72)
    return b.getvalue()

def cbz(path, title, pages, seed, password=None, issue=None, subtitle="SAMPLE COMIC"):
    names = [f"{title}/{i:03d}.jpg" for i in range(1, pages + 1)]
    if password:
        tmp = os.path.join(OUT, "_tmp")
        os.makedirs(os.path.join(tmp, title), exist_ok=True)
        for i, nm in enumerate(names, 1):
            open(os.path.join(tmp, nm), "wb").write(jpg(page(title, i, pages, seed, cover=i == 1, issue=issue, subtitle=subtitle)))
        if os.path.exists(path):
            os.remove(path)
        subprocess.check_call(["zip", "-q", "-r", "-P", password, path, title], cwd=tmp)
        subprocess.check_call(["rm", "-rf", tmp])
        return
    with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as z:
        for i, nm in enumerate(names, 1):
            z.writestr(nm, jpg(page(title, i, pages, seed, cover=i == 1, issue=issue, subtitle=subtitle)))
        z.writestr("ComicInfo.xml", f"<ComicInfo><Title>{title}</Title></ComicInfo>")

def main():
    os.makedirs(OUT, exist_ok=True)
    cbz(os.path.join(OUT, "Signal Drift 007 (2026) (Digital).cbz"), "Signal Drift", 8, 0)
    cbz(os.path.join(OUT, "Moth and Lantern 01.cbz"), "Moth and Lantern", 6, 3)
    cbz(os.path.join(OUT, "The Quiet Orbit (locked).cbz"), "The Quiet Orbit", 5, 4, password="orbit")
    pdf_pages = [page("Tidewater", i, 4, 2, cover=i == 1) for i in range(1, 5)]
    pdf_pages[0].save(os.path.join(OUT, "Tidewater 02.pdf"), "PDF", resolution=110, save_all=True, append_images=pdf_pages[1:])
    print("\n".join(f"{f}: {os.path.getsize(os.path.join(OUT, f))//1024} KB" for f in sorted(os.listdir(OUT))))


if __name__ == "__main__":
    main()
