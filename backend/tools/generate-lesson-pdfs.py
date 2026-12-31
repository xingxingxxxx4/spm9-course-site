"""Regenerate the checked-in original lesson PDFs. Requires reportlab and pypdf."""
import json
import os
import subprocess
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, KeepTogether
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'backend' / 'fixtures' / 'course-pack'
OUTPUT.mkdir(parents=True, exist_ok=True)
data = json.loads(subprocess.check_output([
    'node', '--input-type=module', '-e',
    "import {lessons} from './backend/src/course-pack-data.js'; console.log(JSON.stringify(lessons));"
], cwd=ROOT, encoding='utf-8'))
font_path = Path(os.environ.get('COURSE_PDF_FONT', 'C:/Windows/Fonts/msyh.ttc'))
if font_path.exists():
    pdfmetrics.registerFont(TTFont('CourseChinese', str(font_path), subfontIndex=0))
    FONT = 'CourseChinese'
else:
    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    FONT = 'STSong-Light'
ink, teal = colors.HexColor('#233b49'), colors.HexColor('#16756c')
body = ParagraphStyle('Body', fontName=FONT, fontSize=10.5, leading=17,
                      textColor=ink, spaceAfter=8, wordWrap='CJK', alignment=TA_LEFT)
heading = ParagraphStyle('Heading', parent=body, fontSize=13, leading=20,
                         textColor=teal, spaceBefore=10, spaceAfter=6, keepWithNext=True)
title = ParagraphStyle('Title', parent=body, fontSize=23, leading=31, spaceAfter=10)
small = ParagraphStyle('Small', parent=body, fontSize=9, leading=14, textColor=colors.HexColor('#647984'))


def footer(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(colors.HexColor('#d9e4e6'))
    canvas.line(43, 48, A4[0] - 43, 48)
    canvas.setFont(FONT, 8)
    canvas.setFillColor(colors.HexColor('#647984'))
    canvas.drawString(43, 33, '项目过程管理 | 本站原创教学讲义 | 请结合所购教材阅读')
    canvas.drawRightString(A4[0] - 43, 33, str(doc.page))
    canvas.restoreState()


for i, lesson in enumerate(data, 1):
    path = OUTPUT / f'unit-{i:02d}.pdf'
    doc = SimpleDocTemplate(str(path), pagesize=A4, rightMargin=43, leftMargin=43,
                            topMargin=37, bottomMargin=63,
                            title=f'{lesson["title"]} - 原创讲义', author='项目过程管理课程组')
    flow = [Paragraph(f'学习单元 {i:02d} / 17 · {escape(lesson["weeks"])} · {escape(lesson["reference"])}', small),
            Spacer(1, 9), Paragraph(escape(lesson['title']), title),
            Paragraph('学习目标', heading), Paragraph(escape(lesson['goal']), body),
            Paragraph('核心知识', heading)]
    for j, point in enumerate(lesson['points'], 1):
        flow.append(Paragraph(f'{j}. {escape(point)}', body))
    for label, field in [('贯穿案例：课程学习网站', 'scenario'), ('随堂练习', 'exercise'), ('自查与参考思路', 'solution')]:
        flow.extend([Paragraph(label, heading), Paragraph(escape(lesson[field]), body)])
    flow.extend([Spacer(1, 9), Paragraph('阅读提示：课程主题参考韩万江、姜立新《软件项目管理案例教程》第5版。本文、案例与练习均为本站原创，不是教材摘录或出版社配套课件。', small)])
    doc.build(flow, onFirstPage=footer, onLaterPages=footer)
    reader = PdfReader(path)
    text = ''.join(page.extract_text() for page in reader.pages)
    assert lesson['title'] in text and lesson['goal'] in text
    assert 1 <= len(reader.pages) <= 2
    print(f'{path.name}: {len(reader.pages)} page(s), {len(text)} characters')
