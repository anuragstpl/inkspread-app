#!/usr/bin/env python3
"""A fuller shelf of original comics for the store screenshots: three series, a PDF and a
password-locked issue (password: orbit). Writes to store-samples/."""
import os
import make_samples as ms

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "store-samples")
os.makedirs(OUT, exist_ok=True)
ms.OUT = OUT
books = [
    ("Signal Drift 001.cbz", "Signal Drift", 10, 0, 1),
    ("Signal Drift 002.cbz", "Signal Drift", 9, 6, 2),
    ("Signal Drift 003.cbz", "Signal Drift", 9, 12, 3),
    ("Moth and Lantern 01.cbz", "Moth and Lantern", 8, 3, 1),
    ("Moth and Lantern 02.cbz", "Moth and Lantern", 8, 9, 2),
    ("Paper Kites 01.cbz", "Paper Kites", 8, 7, 1),
    ("Night Market 04.cbz", "Night Market", 8, 11, 4),
    ("Iron Meadow 01.cbz", "Iron Meadow", 8, 8, 1),
]
for name, title, pages, seed, issue in books:
    ms.cbz(os.path.join(OUT, name), title, pages, seed, issue=issue, subtitle="")
ms.cbz(os.path.join(OUT, "The Quiet Orbit (locked).cbz"), "The Quiet Orbit", 6, 4, password="orbit", issue=1, subtitle="")
pdf = [ms.page("Tidewater", i, 6, 2, cover=i == 1, issue=1, subtitle="") for i in range(1, 7)]
pdf[0].save(os.path.join(OUT, "Tidewater 01.pdf"), "PDF", resolution=110, save_all=True, append_images=pdf[1:])
print("\n".join(sorted(os.listdir(OUT))))
