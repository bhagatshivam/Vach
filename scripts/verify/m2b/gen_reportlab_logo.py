#!/usr/bin/env python3
"""12 pages with a logo (top right, level with the running header text) and a strip of footer art on EVERY page, and a different real
figure on every other page: what a decorative picture that repeats looks like. Writes logo.pdf and logo.json."""
import json, os, sys
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import BaseDocTemplate, PageTemplate, Frame, Paragraph, PageBreak, Image
out = sys.argv[1]
img = lambda n: os.path.join(out, 'img', n)
W, H = A4
body = ParagraphStyle('b', fontName='Times-Roman', fontSize=11, leading=15, spaceAfter=8)
LOREM = 'The caravan reached the ridge at dusk, and from there the whole valley lay open beneath them: the river, the long road, the lamps of the town coming on one by one. '
def on_page(c, d):
    c.setFont('Helvetica', 9); c.drawString(60, H - 42, 'LGhead Annual report')
    c.drawImage(img('logo.png'), W - 60 - 70, H - 58, 70, 39)          # level with the header text
    c.drawImage(img('foot.png'), (W - 220) / 2, 22, 220, 31)           # footer art
    c.drawCentredString(W / 2, 60 - 18, '')
templates = [PageTemplate(id='p', frames=[Frame(60, 70, W - 120, H - 150)], onPage=on_page)]
FIGS = ['fig2', 'fig1', 'fig5', 'fig6', 'fig8', 'fig11b']
story, manifest = [], []
for n in range(12):
    if n: story.append(PageBreak())
    tag = f'LG{n + 1}'
    para = lambda t, k=3: Paragraph(f'{t}: ' + LOREM * k, body)
    order = []
    if n % 2 == 0:
        fig = FIGS[(n // 2) % len(FIGS)]
        story += [para(tag + 'a'), Image(img(fig + '.png'), 300, 190), para(tag + 'b', 2)]
        order += [tag + 'a', 'FIG:' + fig, tag + 'b']; figs = [fig]
    else:
        story += [para(tag + 'a', 4), para(tag + 'b', 3)]
        order += [tag + 'a', tag + 'b']; figs = []
    manifest.append({'case': f'logo-page-{n + 1}', 'expect': ('either' if n < 3 else ('place' if figs else 'skip')), 'order': order, 'figs': figs})
BaseDocTemplate(os.path.join(out, 'logo.pdf'), pagesize=A4, pageTemplates=templates, title='logo fixture').build(story)
json.dump({'file': 'logo.pdf', 'generator': 'reportlab-logo', 'pages': manifest}, open(os.path.join(out, 'logo.json'), 'w'), indent=1)
print('logo ok')
