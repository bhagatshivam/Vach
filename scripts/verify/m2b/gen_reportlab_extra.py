#!/usr/bin/env python3
"""The harder reportlab pages for the M2b spike (formats, forms, rotated page, skew, mirror, label over picture, icons beside text)."""
import json, sys, os
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import BaseDocTemplate, PageTemplate, Frame, Paragraph, PageBreak, Image, Flowable, NextPageTemplate

out = sys.argv[1]
img = lambda n: os.path.join(out, 'img', n)
W, H = A4
body = ParagraphStyle('b', fontName='Times-Roman', fontSize=11, leading=15, spaceAfter=8)
cap = ParagraphStyle('c', parent=body, fontName='Times-Italic', fontSize=9.5, leading=12)
LOREM = 'The caravan reached the ridge at dusk, and from there the whole valley lay open beneath them: the river, the long road, the lamps of the town coming on one by one. '
para = lambda tag, n=3: Paragraph(f'{tag}: ' + LOREM * n, body)

class Draw(Flowable):
    def __init__(self, w, h, fn): super().__init__(); self.width, self.height, self.fn = w, h, fn
    def wrap(self, aw, ah): return self.width, self.height
    def draw(self): self.fn(self.canv, self.width, self.height)

def form(c, w, h):
    c.beginForm('fx', 0, 0, w, h); c.drawImage(img('fig2.png'), 0, 0, w, h); c.endForm(); c.saveState(); c.translate(0, 0); c.doForm('fx'); c.restoreState()
def skew(c, w, h):
    c.saveState(); c.transform(1, 0, 0.4, 1, 0, 0); c.drawImage(img('fig1.png'), 0, 0, w - 60, h); c.restoreState()
def mirror(c, w, h):
    c.saveState(); c.translate(w, 0); c.scale(-1, 1); c.drawImage(img('fig5.png'), 0, 0, w, h); c.restoreState()
def over(c, w, h):
    c.drawImage(img('fig11b.png'), 0, 0, w, h); c.setFillColorRGB(1, 1, 1); c.setFont('Helvetica-Bold', 16); c.drawString(20, h / 2, 'XJ label drawn over the picture')
def icons(c, w, h):
    for k in range(4):
        y = h - 46 * (k + 1)
        c.drawImage(img('tile%d.png' % k), 0, y, 36, 36); c.setFont('Times-Roman', 11); c.setFillColorRGB(0, 0, 0)
        c.drawString(46, y + 12, 'XI%d  a bullet with its own little icon beside the line of text' % (k + 1))
def on_rot(c, d): c.setPageRotation(90)
def on_scan75(c, d):
    c.drawImage(img('scan75.png'), W * 0.12, H * 0.1, W * 0.76, H * 0.8)
    t = c.beginText(80, H - 120); t.setFont('Helvetica', 12); t.setTextRenderMode(3)
    for k in range(8): t.textLine(('XH%d ' % (k + 1)) + 'invisible recognised text over the scanned picture of a page')
    c.drawText(t)

frame = Frame(60, 60, W - 120, H - 120, id='f')
templates = [PageTemplate(id='plain', frames=[frame]), PageTemplate(id='rot', frames=[frame], onPage=on_rot), PageTemplate(id='scan', frames=[frame], onPage=on_scan75)]
CASES = [
    ('cmyk-jpeg', 'place', 'plain', [para('XA1'), Image(img('cmyk.jpg'), 300, 200), para('XA2')], ['XA1', 'FIG:cmyk', 'XA2'], ['cmyk']),
    ('gray-jpeg', 'place', 'plain', [para('XB1'), Image(img('gray.jpg'), 300, 200), para('XB2')], ['XB1', 'FIG:gray', 'XB2'], ['gray']),
    ('palette-png', 'place', 'plain', [para('XC1'), Image(img('palette.png'), 300, 200), para('XC2')], ['XC1', 'FIG:palette', 'XC2'], ['palette']),
    ('page-rotate', 'fallback', 'rot', [para('XD1'), Image(img('fig1.png'), 300, 200), para('XD2')], ['XD1', 'XD2'], ['fig1']),
    ('scan-partial', 'fallback', 'scan', [Paragraph(' ', body)], ['XH1'], ['scan75']),
    ('icons-beside', 'fallback', 'plain', [para('XE1', 1), Draw(400, 190, icons), para('XE2', 1)], ['XE1', 'XE2'], []),
    ('form-xobject', 'place', 'plain', [para('XF1'), Draw(300, 200, form), para('XF2')], ['XF1', 'FIG:fig2', 'XF2'], ['fig2']),
    ('skewed', 'fallback', 'plain', [para('XG1'), Draw(280, 160, skew), para('XG2')], ['XG1', 'XG2'], ['fig1']),
    ('mirrored', 'fallback', 'plain', [para('XM1'), Draw(280, 160, mirror), para('XM2')], ['XM1', 'XM2'], ['fig5']),
    ('label-over', 'fallback', 'plain', [para('XK1'), Draw(300, 190, over), para('XK2')], ['XK1', 'XK2'], ['fig11b']),
    ('img-first', 'place', 'plain', [Image(img('fig8.png'), 300, 190), para('XN1'), para('XN2', 2)], ['FIG:fig8', 'XN1', 'XN2'], ['fig8']),
    ('img-last', 'place', 'plain', [para('XO1'), para('XO2'), Image(img('fig1.png'), 320, 200), Paragraph('XOcap: Figure 9. Last on the page.', cap)], ['XO1', 'XO2', 'FIG:fig1', 'XOcap'], ['fig1']),
]
story, manifest = [], []
for k, (case, expect, tpl, items, order, figs) in enumerate(CASES):
    if k: story.extend([NextPageTemplate(tpl), PageBreak()])
    elif tpl != 'plain': raise SystemExit('first case must use the plain template')
    story.extend(items)
    manifest.append({'case': case, 'expect': expect, 'order': order, 'figs': figs})
doc = BaseDocTemplate(os.path.join(out, 'extra-reportlab.pdf'), pagesize=A4, pageTemplates=templates, title='reportlab extra')
doc.build(story)
# the page that must be /Rotate 90 (reportlab's per-page rotation call does not take effect from a template's onPage)
from pypdf import PdfReader, PdfWriter
r = PdfReader(os.path.join(out, 'extra-reportlab.pdf')); w = PdfWriter()
for i, pg in enumerate(r.pages):
    if CASES[i][0] == 'page-rotate': pg.rotate(90)
    w.add_page(pg)
w.write(os.path.join(out, 'extra-reportlab.pdf'))
json.dump({'file': 'extra-reportlab.pdf', 'generator': 'reportlab-extra', 'pages': manifest}, open(os.path.join(out, 'extra-reportlab.json'), 'w'), indent=1)
print('ok', len(manifest))
