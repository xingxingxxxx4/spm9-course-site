from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
target = Path(__file__).with_name("项目过程管理-示例讲义.pdf")
pdf = canvas.Canvas(str(target), pagesize=(595, 842))
pdf.setTitle("项目过程管理：项目管理概述")
for page, heading, sections in [
    (1, "项目管理概述", [
        ("什么是项目？", "项目是为创造独特成果而开展的临时性工作。"),
        ("为什么管理过程？", "明确每一阶段的目标、输入、活动与交付物。"),
        ("案例：校园讲座系统", "先确认报名与签到范围，再规划开发和验收。"),
    ]),
    (2, "课后思考", [
        ("识别干系人", "列出讲座系统的主要干系人及其期望。"),
        ("拆分阶段", "把需求确认、开发、试运行和验收列成里程碑。"),
        ("判断完成", "为每个里程碑写一条可以检查的验收条件。"),
    ]),
]:
    pdf.setFillColor(HexColor("#173346"))
    pdf.rect(0, 643, 595, 199, fill=1, stroke=0)
    pdf.setFillColor(HexColor("#f9e4d1"))
    pdf.setFont("STSong-Light", 16)
    pdf.drawString(52, 772, "项目过程管理 · 教学讲义")
    pdf.setFont("STSong-Light", 36)
    pdf.drawString(52, 706, heading)
    for number, (label, detail) in enumerate(sections, 1):
        y = 566 - 125 * (number - 1)
        pdf.setStrokeColor(HexColor("#d8e1e5"))
        pdf.line(52, y - 58, 543, y - 58)
        pdf.setFillColor(HexColor("#173346"))
        pdf.setFont("STSong-Light", 22)
        pdf.drawString(52, y, f"{number:02d}   {label}")
        pdf.setFont("STSong-Light", 16)
        pdf.drawString(52, y - 35, detail)
    pdf.drawString(52, 60, f"第 {page} 页 / 共 2 页")
    pdf.showPage()
pdf.save()
