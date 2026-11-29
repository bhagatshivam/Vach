#!/usr/bin/env python3
"""Figure bitmaps for the M2b fixtures: each a distinct saturated colour (so a screenshot can tell which figure is where)."""
import sys, os
from PIL import Image, ImageDraw
out = os.path.join(sys.argv[1], 'img'); os.makedirs(out, exist_ok=True)
COLORS = {'fig3': (255, 225, 25), 'fig4': (170, 110, 40), 'fig9': (128, 0, 0), 'fig10': (0, 0, 160), 'fig12': (128, 128, 0), 'fig13': (250, 150, 190), 'fig1': (230, 25, 75), 'fig2': (60, 180, 75), 'fig5': (0, 130, 200), 'fig6': (245, 130, 48), 'fig7': (145, 30, 180), 'fig8': (240, 50, 230),
          'fig11a': (210, 245, 60), 'fig11b': (0, 128, 128), 'icon': (255, 0, 0), 'scan': (250, 250, 240), 'bg': (225, 235, 250)}
for t in range(6): COLORS['tile%d' % t] = [(255, 0, 0), (0, 160, 0), (0, 0, 255), (255, 160, 0), (160, 0, 160), (0, 160, 160)][t]
for name, c in COLORS.items():
    big = name.startswith('fig')
    w, h = (1200, 800) if big else ((1240, 1754) if name in ('scan', 'bg') else (96, 96))
    im = Image.new('RGB', (w, h), c); d = ImageDraw.Draw(im)
    if big:
        d.rectangle([20, 20, w - 20, h - 20], outline=(0, 0, 0), width=12)
        d.line([0, 0, w, h], fill=(255, 255, 255), width=14); d.line([0, h, w, 0], fill=(255, 255, 255), width=14)
    if name == 'scan':
        for y in range(120, h - 100, 60): d.rectangle([100, y, w - 100, y + 20], fill=(30, 30, 30))
    ext = 'jpg' if name == 'fig11a' else 'png'
    im.save(os.path.join(out, f'{name}.{ext}'), quality=88) if ext == 'jpg' else im.save(os.path.join(out, f'{name}.png'))
    if ext == 'jpg': im.save(os.path.join(out, f'{name}.png'))  # reportlab/chromium get the PNG; the JPEG is used by the LibreOffice file
# --- the harder set: formats and shapes a real PDF has ---
import random
random.seed(7)
def photo(path, w, h, base):
    im = Image.new('RGB', (w, h)); px = im.load()
    for y in range(h):
        for x in range(w):
            n = random.randint(-14, 14); k = 0.75 + 0.25 * (x / w)
            px[x, y] = tuple(max(0, min(255, int(c * k) + n)) for c in base)
    im.save(path, quality=82)
photo(os.path.join(out, 'photo.jpg'), 3000, 2000, (200, 120, 40))
rgba = Image.new('RGBA', (400, 300), (0, 0, 0, 0)); ImageDraw.Draw(rgba).ellipse([20, 20, 380, 280], fill=(30, 144, 255, 255)); rgba.save(os.path.join(out, 'alpha.png'))
Image.new('CMYK', (900, 600), (0, 128, 255, 0)).save(os.path.join(out, 'cmyk.jpg'), quality=90)
Image.new('L', (900, 600), 128).save(os.path.join(out, 'gray.jpg'), quality=90)
pal = Image.new('P', (600, 400), 3); pal.putpalette([0, 0, 0, 255, 255, 255, 0, 0, 0, 255, 0, 255] + [0] * 756); pal.save(os.path.join(out, 'palette.png'))
scan75 = Image.new('RGB', (1000, 1250), (245, 245, 235)); d = ImageDraw.Draw(scan75)
for y in range(80, 1200, 55): d.rectangle([80, y, 920, y + 18], fill=(40, 40, 40))
scan75.save(os.path.join(out, 'scan75.png'))
for name, c, size in (('logo', (255, 215, 0), (360, 200)), ('foot', (0, 200, 120), (1200, 170))):
    Image.new('RGB', size, c).save(os.path.join(out, name + '.png'))
# one picture per page for the long PDF (the repeated-image filter would otherwise call six pictures on 200 pages decoration)
for n in range(200):
    Image.new('RGB', (300, 200), ((n * 37) % 256, (n * 91 + 40) % 256, (n * 53 + 90) % 256)).save(os.path.join(out, f'long{n}.png'))
print('images ok')
