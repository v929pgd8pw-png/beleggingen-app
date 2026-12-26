"""Maakt de app-iconen uit het logo (1536x1024). Gebruik: python scripts/make-icons.py <logo>"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).parent.parent / 'icons'
logo = Image.open(sys.argv[1]).convert('RGB').crop((529, 167, 1007, 640)).resize((960, 960), Image.LANCZOS)
RADIUS = 262  # hoekstraal van het logo op 960 px

mask = Image.new('L', (960 * 2, 960 * 2), 0)
ImageDraw.Draw(mask).rounded_rectangle((6, 6, 960 * 2 - 7, 960 * 2 - 7), RADIUS * 2, fill=255)
mask = mask.resize((960, 960), Image.LANCZOS)
rounded = logo.copy(); rounded.putalpha(mask)

# achtergrond zonder afgeronde hoeken: het kleurverloop doorgetrokken vanaf de rand
def background(size, inset):
    """Verloop uit vier randkleuren, met het logo-vlak op `inset` van de rand."""
    points = [(130, 130), (830, 130), (130, 830), (830, 830)]
    small = Image.new('RGB', (2, 2))
    for i, p in enumerate(points):
        small.putpixel((i % 2, i // 2), logo.getpixel(p))
    return small.resize((size, size), Image.BICUBIC)

def full(size, scale):
    big = background(1024, 0)
    side = round(1024 * scale)
    art = logo.resize((side, side), Image.LANCZOS)
    # zachte rand, zodat het logo-vlak onzichtbaar overgaat in de achtergrond
    soft = Image.new('L', (side, side), 0)
    e = round(side * .035)
    ImageDraw.Draw(soft).rounded_rectangle((e, e, side - e, side - e), round(side * RADIUS / 960), fill=255)
    soft = soft.filter(ImageFilter.GaussianBlur(e / 2.2))
    at = (1024 - side) // 2
    big.paste(art, (at, at), soft)
    return big.resize((size, size), Image.LANCZOS)

rounded.resize((192, 192), Image.LANCZOS).save(OUT / 'icon-192.png', optimize=True)
rounded.resize((512, 512), Image.LANCZOS).save(OUT / 'icon-512.png', optimize=True)
full(512, .84).save(OUT / 'maskable-512.png', optimize=True)
full(180, .98).save(OUT / 'apple-touch-icon.png', optimize=True)
