#!/usr/bin/env python3
"""A 14-page textbook-like PDF for the M2b spike: running header (first in the content stream) and footer with the page number (last),
chapter opener, numbered sections, figures with captions "Figure 3.x", bulleted lists, a table, equation pictures inline in a line,
a shaded 'Key idea' box, a margin-note column, side-by-side figures, footnotes. Two pages draw the footer FIRST (a common
generator habit) to see what a text stream that is not in reading order does. Writes textbook.pdf and textbook.json."""
import json, os, sys
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import BaseDocTemplate, PageTemplate, Frame, Paragraph, PageBreak, Image, NextPageTemplate, FrameBreak, Table, TableStyle, Spacer, ListFlowable, ListItem
out = sys.argv[1]
img = lambda n: os.path.join(out, 'img', n)
W, H = A4
body = ParagraphStyle('b', fontName='Times-Roman', fontSize=10.5, leading=14, spaceAfter=7, alignment=4)
h1 = ParagraphStyle('h1', fontName='Helvetica-Bold', fontSize=22, leading=26, spaceAfter=12)
h2 = ParagraphStyle('h2', fontName='Helvetica-Bold', fontSize=13.5, leading=17, spaceBefore=6, spaceAfter=6)
cap = ParagraphStyle('c', parent=body, fontName='Helvetica-Oblique', fontSize=9, leading=11.5, alignment=1)
note = ParagraphStyle('n', parent=body, fontName='Helvetica', fontSize=8.5, leading=11, alignment=0)
box = ParagraphStyle('k', parent=body, backColor=colors.Color(.9, .93, .98), borderPadding=8, borderColor=colors.Color(.5, .6, .75), borderWidth=.6, spaceBefore=8, spaceAfter=12)
L = 'The river leaves the mountains and slows as the valley widens, laying down the silt that it carried through the gorge. Over thousands of years the channel wanders across its plain, cutting one bank and building the other. '
P = lambda tag, n=2: Paragraph(f'{tag}: ' + L * n, body)

state = {'footer_first': set()}
def header(c, title):
    c.setFont('Helvetica', 8.5); c.setFillColor(colors.Color(.35, .35, .35)); c.drawString(60, H - 40, 'CHAPTER 3  Rivers and their valleys'); c.drawRightString(W - 60, H - 40, title); c.line(60, H - 46, W - 60, H - 46)
def footer(c, n):
    c.setFont('Helvetica', 9); c.setFillColor(colors.black); c.drawCentredString(W / 2, 32, str(n))
def on_start(c, d):
    header(c, 'Valleys')
    if d.page in state['footer_first']: footer(c, d.page + 40)
def on_end(c, d):
    if d.page not in state['footer_first']: footer(c, d.page + 40)

main = Frame(60, 60, W - 120, H - 130, id='m')
narrow = Frame(60, 60, (W - 120) * 0.68, H - 130, id='n'); margin = Frame(60 + (W - 120) * 0.72, 60, (W - 120) * 0.28, H - 130, id='mg')
templates = [PageTemplate(id='main', frames=[main], onPage=on_start, onPageEnd=on_end), PageTemplate(id='margin', frames=[narrow, margin], onPage=on_start, onPageEnd=on_end)]

CASES = []
def case(name, expect, tpl, items, order, figs=(), footer_first=False):
    CASES.append((name, expect, tpl, items, order, list(figs), footer_first))

fig = lambda n, w, h: Image(img(n), w, h)
case('opener', 'place', 'main', [Paragraph('TA0 3.1 How rivers shape land', h1), P('TA1'), P('TA2'), fig('fig2.png', 330, 200), Paragraph('TAcap: Figure 3.1 A river leaving the hills.', cap), P('TA3', 3)], ['TA0', 'TA1', 'TA2', 'FIG:fig2', 'TAcap', 'TA3'], ['fig2'])
case('list-table', 'skip', 'main', [Paragraph('TB0 3.2 Measuring flow', h2), P('TB1'), ListFlowable([ListItem(Paragraph('TB2 discharge in cubic metres', body)), ListItem(Paragraph('TB3 width and depth of the channel', body))], bulletType='bullet'), Table([['TB4 Site', 'TB5 Flow'], ['Upper', '12'], ['Lower', '48']], style=TableStyle([('GRID', (0, 0), (-1, -1), .5, colors.grey)])), Spacer(1, 8), P('TB6', 3)], ['TB0', 'TB1', 'TB2', 'TB3', 'TB4', 'TB6'], [])
case('margin-notes', 'fallback', 'margin', [P('TC1', 4), fig('fig1.png', 250, 160), Paragraph('TCcap: Figure 3.2 Meanders.', cap), P('TC2', 4), FrameBreak(), Paragraph('TCn1 Margin note: a meander is a bend.', note), Paragraph('TCn2 Margin note: oxbow lakes form when a bend is cut off.', note)], ['TC1', 'TCcap', 'TC2', 'TCn1', 'TCn2'], ['fig1'])
case('two-figs', 'place', 'main', [P('TD1', 2), fig('fig11a.png', 300, 170), Paragraph('TDa Figure 3.3 Upper course.', cap), P('TD2', 2), fig('fig11b.png', 300, 170), Paragraph('TDb Figure 3.4 Lower course.', cap), P('TD3', 2)], ['TD1', 'FIG:fig11a', 'TDa', 'TD2', 'FIG:fig11b', 'TDb', 'TD3'], ['fig11a', 'fig11b'])
case('text-only', 'skip', 'main', [Paragraph('TE0 3.3 Deposition', h2), P('TE1', 4), P('TE2', 4), P('TE3', 3)], ['TE0', 'TE1', 'TE2', 'TE3'], [])
case('equations-inline', 'place', 'main', [P('TF1', 2), Paragraph('TF2: The speed is given by <img src="%s" width="40" height="14" valign="middle"/> where the slope is small and <img src="%s" width="24" height="14" valign="middle"/> is the depth.' % (img('icon.png'), img('icon.png')) + L, body), fig('fig5.png', 320, 190), Paragraph('TFcap: Figure 3.5 A gauging station.', cap), P('TF3', 2)], ['TF1', 'TF2', 'FIG:fig5', 'TFcap', 'TF3'], ['fig5'])
case('wide-figure-list', 'place', 'main', [Paragraph('TG0 3.4 Stages', h2), fig('fig8.png', 440, 190), Paragraph('TGcap: Figure 3.6 The stages of a valley.', cap), ListFlowable([ListItem(Paragraph('TG1 youth', body)), ListItem(Paragraph('TG2 maturity', body)), ListItem(Paragraph('TG3 old age', body))], bulletType='1'), P('TG4', 2)], ['TG0', 'FIG:fig8', 'TGcap', 'TG1', 'TG2', 'TG3', 'TG4'], ['fig8'])
case('margin-notes-text', 'skip', 'margin', [P('TH1', 5), P('TH2', 4), FrameBreak(), Paragraph('THn1 Margin note on this page.', note)], ['TH1', 'TH2', 'THn1'], [])
case('figure-last-footnote', 'place', 'main', [P('TI1', 3), P('TI2', 3), fig('fig6.png', 280, 170), Paragraph('TIcap: Figure 3.7 A floodplain.', cap), Paragraph('TIfn 1 A footnote at the foot of the text block.', note)], ['TI1', 'TI2', 'FIG:fig6', 'TIcap', 'TIfn'], ['fig6'])
case('side-by-side', 'fallback', 'main', [P('TJ1', 2), Table([[fig('fig1.png', 200, 130), fig('fig2.png', 200, 130)]]), Paragraph('TJcap: Figure 3.8 Two rivers compared.', cap), P('TJ2', 2)], ['TJ1', 'TJcap', 'TJ2'], ['fig1', 'fig2'])
case('sidebar-fig', 'place', 'main', [P('TK1', 2), Paragraph('<b>TKbox Key idea:</b> erosion is greatest on the outside of a bend.', box), fig('fig7.png', 300, 190), Paragraph('TKcap: Figure 3.9 Erosion.', cap), P('TK2', 2)], ['TK1', 'TKbox', 'FIG:fig7', 'TKcap', 'TK2'], ['fig7'])
case('footer-first', 'place', 'main', [P('TL1', 3), fig('fig2.png', 300, 190), Paragraph('TLcap: Figure 3.10 A page whose footer is written first.', cap), P('TL2', 2)], ['TL1', 'FIG:fig2', 'TLcap', 'TL2'], ['fig2'], True)
case('footer-first-text', 'skip', 'main', [Paragraph('TM0 3.5 Summary', h2), P('TM1', 4), P('TM2', 3)], ['TM0', 'TM1', 'TM2'], [], True)
case('closing', 'place', 'main', [P('TN1', 2), fig('fig11b.png', 340, 210), Paragraph('TNcap: Figure 3.11 The delta.', cap), P('TN2', 3)], ['TN1', 'FIG:fig11b', 'TNcap', 'TN2'], ['fig11b'])

story, manifest = [], []
for k, (name, expect, tpl, items, order, figs, ff) in enumerate(CASES):
    if k: story.extend([NextPageTemplate(tpl), PageBreak()])
    elif tpl != 'main': raise SystemExit('first page must be main')
    story.extend(items)
    if ff: state['footer_first'].add(k + 1)
    manifest.append({'case': name, 'expect': expect, 'order': order, 'figs': figs})
BaseDocTemplate(os.path.join(out, 'textbook.pdf'), pagesize=A4, pageTemplates=templates, title='Textbook').build(story)
json.dump({'file': 'textbook.pdf', 'generator': 'reportlab-textbook', 'pages': manifest}, open(os.path.join(out, 'textbook.json'), 'w'), indent=1)
print('textbook ok', len(manifest))
