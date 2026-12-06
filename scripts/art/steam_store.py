"""Builds the Steam store page's images from the four paintings in docs/art-requests.md, 19.

Run from the repo root (it needs Pillow):
    python3 scripts/art/steam_store.py
Reads  art/concepts/sheets/steam-{wide,tall,title}.jpeg and the game's icon
Writes art/steam/*  (upload these in Steamworks: Store Presence > Graphical Assets, and Library Assets)

No painting has words in it. The title is keyed off its magenta once and laid
on each capsule, so the name reads the same everywhere. Sizes are Valve's, as
checked on 6 December 2026 (partner.steamgames.com/doc/store/assets).
Each crop is (left, top, width) as fractions of its painting, with the height
following from the capsule's shape; the title is (centre x, top, width) as
fractions of the capsule.
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_art import CLIENT_ASSETS, SHEETS, keyed_painting  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "art" / "steam"

# name: (painting, (width, height), crop (left, top, width), title (centre x, top, width) or None)
CAPSULES = {
    "header_capsule": ("wide", (920, 430), (0.06, 0.0, 0.908), (0.30, 0.04, 0.52)),
    "library_header": ("wide", (920, 430), (0.06, 0.0, 0.908), (0.30, 0.04, 0.52)),
    "small_capsule": ("wide", (462, 174), (0.0, 0.0, 1.0), (0.31, None, 0.56)),
    "main_capsule": ("wide", (1232, 706), (0.126, 0.0, 0.741), (0.33, 0.03, 0.56)),
    "vertical_capsule": ("tall", (748, 896), (0.0, 0.158, 1.0), (0.5, 0.05, 0.86)),
    "library_capsule": ("tall", (600, 900), (0.0, 0.0, 1.0), (0.5, 0.08, 0.88)),
    "library_hero": ("wide", (3840, 1240), (0.0, 0.12, 1.0), None),
}


def crop(painting: Image.Image, size: tuple[int, int], box: tuple[float, float, float]) -> Image.Image:
    width, height = painting.size
    left, top, share = box
    w = round(width * share)
    h = round(w * size[1] / size[0])
    if h > height:  # the shape is taller than the painting allows: keep the full height and narrow the width
        h = height
        w = round(h * size[0] / size[1])
    x = min(round(width * left), width - w)
    y = min(round(height * top), height - h)
    return painting.crop((x, y, x + w, y + h)).resize(size, Image.LANCZOS)


def with_title(capsule: Image.Image, title: Image.Image, place: tuple[float, float | None, float]) -> Image.Image:
    centre, top, share = place
    w = round(capsule.width * share)
    h = round(title.height * w / title.width)
    # No drop shadow: blurred under the plaque's open scrollwork it showed as a box.
    sized = title.resize((w, h), Image.LANCZOS)
    x = round(capsule.width * centre - w / 2)
    y = round((capsule.height - h) / 2) if top is None else round(capsule.height * top)
    out = capsule.convert("RGBA")
    out.alpha_composite(sized, (x, y))
    return out.convert("RGB")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    paintings = {name: Image.open(SHEETS / f"steam-{name}.jpeg").convert("RGB") for name in ("wide", "tall")}
    title = keyed_painting(Image.open(SHEETS / "steam-title.jpeg"))
    title = title.crop(title.getchannel("A").getbbox())

    for name, (painting, size, box, place) in CAPSULES.items():
        capsule = crop(paintings[painting], size, box)
        if place:
            capsule = with_title(capsule, title, place)
        suffix = "png" if name == "library_hero" else "jpg"
        capsule.save(OUT / f"{name}.{suffix}", quality=92)

    # The library logo: the title alone, clear around it, at most 1280 wide and 720 tall.
    scale = min(1280 / title.width, 720 / title.height)
    title.resize((round(title.width * scale), round(title.height * scale)), Image.LANCZOS).save(OUT / "library_logo.png", optimize=True)

    # The icons: the game's own kettle, so Steam shows the same one as the browser tab and the phone.
    icon = Image.open(CLIENT_ASSETS / "icon.png").convert("RGB")
    icon.resize((184, 184), Image.LANCZOS).save(OUT / "community_icon.jpg", quality=95)
    icon.save(OUT / "client_icon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print(f"wrote {len(list(OUT.iterdir()))} files to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
