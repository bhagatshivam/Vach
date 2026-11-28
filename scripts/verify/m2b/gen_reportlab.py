#!/usr/bin/env python3
"""reportlab fixtures for the M2b spike (scripts/verify/gen-m2b-pdfs.mjs runs this): one case per page, plus a JSON manifest
saying what each page is and what the reader should make of it.

usage: gen_reportlab.py OUT_DIR   (the orchestrator has already written OUT_DIR/img/*.png)
"""
import json, sys, os
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import BaseDocTemplate, PageTemplate, Frame, Paragraph, PageBreak, Image, Flowable, NextPageTemplate, FrameBreak

out = sys.argv[1]
img = lambda name: os.path.join(out, 'img', name)
W, H = A4
body = ParagraphStyle('b', fontName='Times-Roman', fontSize=11, leading=15, spaceAfter=8)
cap = ParagraphStyle('c', parent=body, fontName='Times-Italic', fontSize=9.5, leading=12)
head = ParagraphStyle('h', parent=body, fontName='Times-Bold', fontSize=18, leading=22, spaceAfter=10)
LOREM = 'The caravan reached the ridge at dusk, and from there the whole valley lay open beneath them: the river, the long road, the lamps of the town coming on one by one. '
para = lambda tag, n=3: Paragraph(f'{tag}: ' + LOREM * n, body)

class Draw(Flowable):
    def __init__(self, w, h, fn):
        super().__init__(); self.width, self.height, self.fn = w, h, fn
    def wrap(self, aw, ah): return self.width, self.height
    def draw(self): self.fn(self.canv, self.width, self.height)

def rot(c, w, h):
    c.saveState(); c.translate(w / 2, h / 2); c.rotate(90); c.drawImage(img('fig6.png'), -h / 2, -w / 2, h, w); c.restoreState()
def clip(c, w, h):
    c.saveState(); p = c.beginPath(); p.circle(w / 2, h / 2, min(w, h) / 2); c.clipPath(p, stroke=0, fill=0)
    c.drawImage(img('fig7.png'), -40, -40, w + 80, h + 80); c.restoreState()
def inline(c, w, h): c.drawInlineImage(img('fig8.png'), 0, 0, w, h)
def grid(c, w, h):
    for r in range(5):
        for k in range(6): c.drawImage(img('tile%d.png' % ((r * 6 + k) % 6)), k * 42, r * 42, 38, 38)
def on_bg(c, d): c.drawImage(img('bg.png'), 0, 0, W, H)
def on_ocr(c, d):
    c.drawImage(img('scan.png'), 0, 0, W, H)
    t = c.beginText(60, H - 100); t.setFont('Helvetica', 12); t.setTextRenderMode(3)
    for k in range(10): t.textLine(('RI%d ' % (k + 1)) + 'the quick brown fox jumps over the lazy dog and the river ran on')
    c.drawText(t)

frame = Frame(60, 60, W - 120, H - 120, id='f')
colw = (W - 140) / 2
cols = [Frame(60, 60, colw, H - 120, id='c1'), Frame(80 + colw, 60, colw, H - 120, id='c2')]
templates = [PageTemplate(id='plain', frames=[frame]), PageTemplate(id='bg', frames=[frame], onPage=on_bg), PageTemplate(id='ocr', frames=[frame], onPage=on_ocr), PageTemplate(id='twocol', frames=cols)]

# (case, expect, template, items, reading order, figures)
CASES = [
    ('fig-between', 'place', 'plain', [para('RA1'), para('RA2'), Image(img('fig1.png'), 300, 180), para('RA3'), para('RA4', 2)], ['RA1', 'RA2', 'FIG:fig1', 'RA3', 'RA4'], ['fig1']),
    ('fig-caption', 'place', 'plain', [para('RB1'), Image(img('fig2.png'), 320, 200), Paragraph('RBcap: Figure 2. A picture and its caption.', cap), para('RB2'), para('RB3', 2)], ['RB1', 'FIG:fig2', 'RBcap', 'RB2', 'RB3'], ['fig2']),
    ('icon-inline', 'skip', 'plain', [Paragraph('RC1: ' + LOREM + ' Tap <img src="%s" width="12" height="12" valign="middle"/> to continue. ' % img('icon.png') + LOREM, body), para('RC2', 3)], ['RC1', 'RC2'], []),
    ('background', 'skip', 'bg', [Paragraph('RD1: ' + LOREM * 3, body), Paragraph('RD2: ' + LOREM * 2, body)], ['RD1', 'RD2'], []),
    ('two-column-fig', 'fallback', 'twocol', [Paragraph('RE1: ' + LOREM * 4, body), Image(img('fig5.png'), 200, 150), Paragraph('RE2: ' + LOREM * 4, body), FrameBreak(), Paragraph('RE3: ' + LOREM * 6, body), Paragraph('RE4: ' + LOREM * 3, body)], ['RE1', 'RE2', 'RE3', 'RE4'], ['fig5']),
    ('rotated', 'fallback', 'plain', [para('RF1'), Draw(180, 280, rot), para('RF2')], ['RF1', 'RF2'], ['fig6']),
    ('clipped', 'fallback', 'plain', [para('RG1'), Draw(220, 220, clip), para('RG2')], ['RG1', 'RG2'], ['fig7']),
    ('inline-bi', 'place', 'plain', [para('RH1'), Draw(260, 160, inline), para('RH2')], ['RH1', 'FIG:fig8', 'RH2'], ['fig8']),
    ('scan-ocr', 'skip', 'ocr', [Paragraph(' ', body)], ['RI1'], []),
    ('many-small', 'fallback', 'plain', [para('RJ1', 2), Draw(250, 210, grid), para('RJ2', 2)], ['RJ1', 'RJ2'], []),
    ('two-figs', 'place', 'plain', [Paragraph('RK0 Chapter heading', head), para('RK1', 2), Image(img('fig11a.png'), 280, 150), para('RK2', 2), Image(img('fig11b.png'), 280, 150), para('RK3', 2)], ['RK0', 'RK1', 'FIG:fig11a', 'RK2', 'FIG:fig11b', 'RK3'], ['fig11a', 'fig11b']),
]

story, manifest = [], []
for k, (case, expect, tpl, items, order, figs) in enumerate(CASES):
    if k == 0: pass
    else: story.extend([NextPageTemplate(tpl), PageBreak()])
    story.extend(items)
    manifest.append({'case': case, 'expect': expect, 'order': order, 'figs': figs})
doc = BaseDocTemplate(os.path.join(out, 'reportlab.pdf'), pagesize=A4, pageTemplates=templates, title='reportlab fixtures')
# the first page uses the first template ('plain'), which is the first case's
doc.build(story)
json.dump({'file': 'reportlab.pdf', 'generator': 'reportlab', 'pages': manifest}, open(os.path.join(out, 'reportlab.json'), 'w'), indent=1)
print('ok', len(manifest))
