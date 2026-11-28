#!/usr/bin/env python3
"""A long PDF for the M2b bounded-mounting check: 200 pages, most with a figure between paragraphs, every 7th a two-column page with a
figure (falls back), every 11th plain text. Every page starts with LONG_<n>."""
import os, sys
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import BaseDocTemplate, PageTemplate, Frame, Paragraph, PageBreak, Image, NextPageTemplate, FrameBreak
out = sys.argv[1]
img = lambda n: os.path.join(out, 'img', n)
W, H = A4
body = ParagraphStyle('b', fontName='Times-Roman', fontSize=11, leading=15, spaceAfter=8)
LOREM = 'The caravan reached the ridge at dusk, and from there the whole valley lay open beneath them: the river, the long road, the lamps of the town coming on one by one. '
colw = (W - 140) / 2
templates = [PageTemplate(id='plain', frames=[Frame(60, 60, W - 120, H - 120)]), PageTemplate(id='two', frames=[Frame(60, 60, colw, H - 120), Frame(80 + colw, 60, colw, H - 120)])]
figs = ['fig1.png', 'fig2.png', 'fig5.png', 'fig6.png', 'fig8.png', 'fig11b.png']
story = []
for n in range(200):
    kind = 'two' if n % 7 == 6 else ('text' if n % 11 == 10 else 'fig')
    if n: story.extend([NextPageTemplate('two' if kind == 'two' else 'plain'), PageBreak()])
    p = lambda t, k=2: Paragraph(f'{t}: ' + LOREM * k, body)
    if kind == 'fig': story += [p(f'LONG_{n}', 3), Image(img(figs[n % len(figs)]), 300, 190), p(f'LONGb_{n}', 2)]
    elif kind == 'two': story += [p(f'LONG_{n}', 4), Image(img(figs[n % len(figs)]), 190, 130), p(f'LONGb_{n}', 4), FrameBreak(), p(f'LONGc_{n}', 6)]
    else: story += [p(f'LONG_{n}', 5), p(f'LONGb_{n}', 4)]
BaseDocTemplate(os.path.join(out, 'm2b-long.pdf'), pagesize=A4, pageTemplates=templates).build(story)
print('long ok')
