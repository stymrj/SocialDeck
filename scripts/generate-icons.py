"""Generate original instrument-panel PNG icons for SocialDeck."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / 'icons'
ICONS_DIR.mkdir(parents=True, exist_ok=True)

SIZES = (16, 32, 48, 128)


def create_icon(size: int) -> Image.Image:
    scale = 4
    hi = size * scale
    img = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))

    # Deep brand teal gradient (#004651 -> #0E6975) matching instrument panel ground
    bg = Image.new('RGBA', (hi, hi), (0, 0, 0, 0))
    bg_px = bg.load()
    c1 = (0, 70, 81)      # #004651
    c2 = (18, 118, 125)   # #12767D
    for y in range(hi):
        for x in range(hi):
            t = (x + y) / max(1, 2 * (hi - 1))
            r = int(c1[0] + (c2[0] - c1[0]) * t)
            g = int(c1[1] + (c2[1] - c1[1]) * t)
            b = int(c1[2] + (c2[2] - c1[2]) * t)
            bg_px[x, y] = (r, g, b, 255)

    mask = Image.new('L', (hi, hi), 0)
    mask_draw = ImageDraw.Draw(mask)
    pad = max(2, hi // 16)
    radius = max(4, hi // 4)
    mask_draw.rounded_rectangle([pad, pad, hi - pad, hi - pad], radius=radius, fill=255)
    img = Image.composite(bg, img, mask)
    draw = ImageDraw.Draw(img)

    # Instrument panel layered card + timeline readout bars
    r_card = max(3, hi // 10)
    back_box = [int(hi * 0.27), int(hi * 0.21), int(hi * 0.78), int(hi * 0.67)]
    draw.rounded_rectangle(back_box, radius=r_card, fill=(227, 238, 240, 88))

    front_box = [int(hi * 0.20), int(hi * 0.33), int(hi * 0.71), int(hi * 0.78)]
    draw.rounded_rectangle(front_box, radius=r_card, fill=(243, 247, 247, 252))

    # Brand teal instrument bar + bright teal track bar
    bar_x1 = int(hi * 0.29)
    bar_h = max(3, hi // 15)
    draw.rounded_rectangle(
        [bar_x1, int(hi * 0.45), int(hi * 0.61), int(hi * 0.45) + bar_h],
        radius=max(1, bar_h // 2),
        fill=(0, 70, 81, 255),
    )
    draw.rounded_rectangle(
        [bar_x1, int(hi * 0.58), int(hi * 0.52), int(hi * 0.58) + bar_h],
        radius=max(1, bar_h // 2),
        fill=(79, 179, 169, 255),
    )

    # Signature live-state beacon dot in #E44B25
    dot_r = max(4, int(hi * 0.085))
    cx, cy = int(hi * 0.74), int(hi * 0.25)
    draw.ellipse([cx - dot_r, cy - dot_r, cx + dot_r, cy + dot_r], fill=(228, 75, 37, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    for size in SIZES:
        out_path = ICONS_DIR / f'icon-{size}.png'
        icon = create_icon(size)
        icon.save(out_path, format='PNG')
        print(f'Generated {out_path} ({icon.size[0]}x{icon.size[1]})')


if __name__ == '__main__':
    main()
