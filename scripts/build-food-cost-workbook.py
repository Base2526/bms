"""Build the Thai food cost workbook that visitors download from /learn/recipe-food-cost.

Usage:  pip install xlsxwriter==3.2.0
        python scripts/build-food-cost-workbook.py [output.xlsx]

Every answer is a live Excel formula. The value stored beside it is worked out here with exact fractions
and no BMS code, so the file also reads correctly in previews that do not calculate.
scripts/food-cost-workbook-contract.test.mts compares both with the real BMS calculators, and
scripts/food-cost-workbook-db-contract.test.mts repeats the exercise in a real database.
"""
from __future__ import annotations

import datetime
import math
import sys
from fractions import Fraction as F
from pathlib import Path

import xlsxwriter

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else (
    Path(__file__).resolve().parent.parent / "apps/web/public/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx")
START, TASK, WORK, KEY, OWN = "เริ่มที่นี่", "1 โจทย์", "2 คิดมือ", "3 เฉลย", "4 เมนูของคุณ"
FONT = "Tahoma"


def r2(x: F) -> F:
    return F(math.floor(x * 100 + F(1, 2)), 100)


def up2(x: F) -> F:
    return F(math.ceil(x * 100), 100)


def d(x) -> F:
    return F(str(x))


# ---- the example -------------------------------------------------------------------------
# sku, name, unit, usable, yield %, catalog cost, received quantity
SHRIMP, RICE, EGG, VEG = range(4)
ITEMS = [
    ("DEMO-FC-SHRIMP", "กุ้งสด", "กรัม", 80, 60, "0.28"),
    ("DEMO-FC-RICE", "ข้าวสาร", "กรัม", 100, None, "0.04"),
    ("DEMO-FC-EGG", "ไข่ไก่", "ฟอง", 1, None, "4.50"),
    ("DEMO-FC-VEG", "ผักรวม", "กรัม", 40, 80, "0.05"),
]
MENU = ("DEMO-FC-FRIEDRICE", "ข้าวผัดกุ้ง (ตัวอย่างต้นทุน)")
GIVEN = [  # label, value, unit, number format, note
    ("Q-Factor", 5, "% ของต้นทุนวัตถุดิบ", "0", "เผื่อน้ำมัน เกลือ ผักชีโรย"),
    ("ค่าแรง: เวลา", 5, "นาที-คนต่อจาน", "0", ""),
    ("ค่าแรง: อัตรา", 60, "บาทต่อชั่วโมง-คน", "0.00", ""),
    ("แก๊ส: ปริมาณ", 0.028, "กก. ต่อจาน", "0.000", ""),
    ("แก๊ส: ราคา", 30, "บาทต่อ กก.", "0.00", ""),
    ("ราคาหน้าร้าน", 139, "บาท รวม VAT แล้ว", "0.00", ""),
    ("ราคาเดลิเวอรี", 179, "บาท รวม VAT แล้ว", "0.00", ""),
    ("VAT", 7, "%", "0", ""),
    ("GP เดลิเวอรี", 30, "% ของยอดที่ลูกค้าจ่าย", "0", ""),
    ("ค่ากล่องเดลิเวอรี", 5, "บาทต่อจาน", "0.00", ""),
    ("เป้า Food cost", 35, "%", "0", "เป็นตัวอย่าง ไม่ใช่ค่ามาตรฐาน"),
    ("ขายหน้าร้าน", 3, "จาน", "0", "ใช้ในตอนที่ 3"),
]
RECEIPTS = [  # item, quantity, unit cost
    (SHRIMP, 5000, "0.28", "ใบสั่งซื้อที่ 1"),
    (SHRIMP, 5000, "0.30", "ใบสั่งซื้อที่ 2 (แยกใบ เพราะราคาไม่เท่ากัน)"),
    (RICE, 10000, "0.04", "รวมในใบที่ 1 ได้"),
    (EGG, 100, "4.50", "รวมในใบที่ 1 ได้"),
    (VEG, 2000, "0.05", "รวมในใบที่ 1 ได้"),
]
ITEM_ROW, GIVEN_ROW, RECEIPT_ROW = 6, 13, 29  # first data row (1-based) of each table on the task sheet


def task(col: str, row: int) -> str:
    return f"'{TASK}'!${col}${row}"


def item(col: str, i: int) -> str:
    return task(col, ITEM_ROW + i)


def given(name: str) -> str:
    return task("C", GIVEN_ROW + [g[0] for g in GIVEN].index(name))


def receipt(col: str, i: int) -> str:
    return task(col, RECEIPT_ROW + i)


# ---- independent answers -----------------------------------------------------------------
qty = [math.ceil(F(i[3]) * 100 / (i[4] or 100)) for i in ITEMS]
g = {name: d(value) for name, value, *_ in GIVEN}
line = [q * d(i[5]) for q, i in zip(qty, ITEMS)]
ingredients = sum(line)
q_factor = ingredients * g["Q-Factor"] / 100
food = r2(ingredients + q_factor)
overhead = g["ค่าแรง: เวลา"] * g["ค่าแรง: อัตรา"] / 60 + g["แก๊ส: ปริมาณ"] * g["แก๊ส: ราคา"]
total = r2(ingredients + q_factor + overhead)
vat = 1 + g["VAT"] / 100
net, net_d = g["ราคาหน้าร้าน"] / vat, g["ราคาเดลิเวอรี"] / vat
target = g["เป้า Food cost"] / 100
gp = g["ราคาเดลิเวอรี"] * g["GP เดลิเวอรี"] / 100
avg = (5000 * d("0.28") + 5000 * d("0.30")) / 10000
line3 = [qty[SHRIMP] * avg, *line[1:]]
food3 = r2(sum(line3) * (1 + g["Q-Factor"] / 100))
sold = int(g["ขายหน้าร้าน"])

COST = "รูปแบบสต็อก → กางแถวสูตร → ต้นทุนประมาณการสูตร"
PRICE = "รูปแบบสต็อก → กางแถวสูตร → จำลองราคาและจุดคุ้มทุน"
ACTUAL = "รายงาน → ต้นทุนจริงและ Menu Engineering"
A = lambda n: f"D{ANSWER_ROW[n]}"  # an earlier answer on the answer sheet
ANSWER_ROW: dict[int, int] = {}

# number, question, how to work it out, formula, exact value, format, unit, where BMS shows it, worked line
def questions():
    s = lambda i: f"ROUNDUP(ROUND({item('D', i)}*100/{item('E', i)},6),0)"
    return [
        ("ตอนที่ 1 ต้นทุนอาหารต่อจาน (ใช้ต้นทุนที่กรอกในสินค้า)", [
            (1, "กุ้งที่ต้องตัดสต็อก", "ใช้ได้จริง ÷ Yield แล้วปัดขึ้นเป็นหน่วยเต็ม", lambda: s(SHRIMP), qty[SHRIMP], "0", "กรัม", "รูปแบบสต็อก → สูตร → ช่องจำนวน หลังใส่ Yield และใช้ได้จริง", "80 ÷ 60% = 133.33 ปัดขึ้นเป็น 134"),
            (2, "ผักที่ต้องตัดสต็อก", "ใช้ได้จริง ÷ Yield แล้วปัดขึ้นเป็นหน่วยเต็ม", lambda: s(VEG), qty[VEG], "0", "กรัม", "รูปแบบสต็อก → สูตร → ช่องจำนวน หลังใส่ Yield และใช้ได้จริง", "40 ÷ 80% = 50"),
            (3, "ต้นทุนกุ้ง", "จำนวนตัดสต็อก × ต้นทุนต่อหน่วย (ไม่ต้องหาร Yield ซ้ำ)", lambda: f"ROUND({A(1)}*{item('F', SHRIMP)},2)", r2(line[SHRIMP]), "0.00", "บาท", COST, "134 × 0.28 = 37.52"),
            (4, "ต้นทุนข้าวสาร", "จำนวน × ต้นทุนต่อหน่วย", lambda: f"ROUND({item('D', RICE)}*{item('F', RICE)},2)", r2(line[RICE]), "0.00", "บาท", COST, "100 × 0.04 = 4.00"),
            (5, "ต้นทุนไข่", "จำนวน × ต้นทุนต่อหน่วย", lambda: f"ROUND({item('D', EGG)}*{item('F', EGG)},2)", r2(line[EGG]), "0.00", "บาท", COST, "1 × 4.50 = 4.50"),
            (6, "ต้นทุนผัก", "จำนวนตัดสต็อก × ต้นทุนต่อหน่วย", lambda: f"ROUND({A(2)}*{item('F', VEG)},2)", r2(line[VEG]), "0.00", "บาท", COST, "50 × 0.05 = 2.50"),
            (7, "รวมวัตถุดิบ", "บวกข้อ 3 ถึง 6", lambda: f"ROUND(SUM({A(3)}:{A(6)}),2)", r2(ingredients), "0.00", "บาท", COST, "37.52 + 4.00 + 4.50 + 2.50 = 48.52"),
            (8, "Q-Factor", "รวมวัตถุดิบ × 5%", lambda: f"ROUND({A(7)}*{given('Q-Factor')}/100,2)", r2(q_factor), "0.00", "บาท", COST, "48.52 × 5% = 2.426 ปัดเป็น 2.43"),
            (9, "ต้นทุนอาหารต่อจาน", "รวมวัตถุดิบ + Q-Factor ที่ยังไม่ปัด แล้วค่อยปัดครั้งเดียว", lambda: f"ROUND({A(7)}*(1+{given('Q-Factor')}/100),2)", food, "0.00", "บาท", COST, "48.52 + 2.426 = 50.946 ปัดเป็น 50.95"),
        ]),
        ("ตอนที่ 2 ราคาขายและกำไรส่วนเกิน", [
            (10, "หน้าร้าน: รายรับก่อน VAT", "ราคารวม VAT ÷ 1.07", lambda: f"ROUND({given('ราคาหน้าร้าน')}/(1+{given('VAT')}/100),2)", r2(net), "0.00", "บาท", PRICE, "139 ÷ 1.07 = 129.91"),
            (11, "หน้าร้าน: Food cost %", "ต้นทุนอาหาร (ข้อ 9) ÷ รายรับก่อน VAT ที่ยังไม่ปัด × 100", lambda: f"ROUND({A(9)}/({given('ราคาหน้าร้าน')}/(1+{given('VAT')}/100))*100,2)", r2(food / net * 100), "0.00", "%", PRICE, "50.95 ÷ 129.9065 × 100 = 39.22"),
            (12, "ราคารวม VAT ขั้นต่ำให้ถึงเป้า 35%", "ต้นทุนอาหาร ÷ 35% × 1.07 แล้วปัดขึ้นเป็นสตางค์", lambda: f"ROUNDUP(ROUND({A(9)}/({given('เป้า Food cost')}/100)*(1+{given('VAT')}/100),6),2)", up2(food / target * vat), "0.00", "บาท", PRICE, "50.95 ÷ 0.35 × 1.07 = 155.7614 ปัดขึ้นเป็น 155.77"),
            (13, "ต้นทุนรวมค่าแรงและแก๊สต่อจาน", "วัตถุดิบ + Q-Factor ที่ยังไม่ปัด + ค่าแรง + แก๊ส แล้วปัดครั้งเดียว", lambda: f"ROUND({A(7)}*(1+{given('Q-Factor')}/100)+{given('ค่าแรง: เวลา')}/60*{given('ค่าแรง: อัตรา')}+{given('แก๊ส: ปริมาณ')}*{given('แก๊ส: ราคา')},2)", total, "0.00", "บาท", COST, "50.946 + 5.00 + 0.84 = 56.786 ปัดเป็น 56.79"),
            (14, "หน้าร้าน: กำไรส่วนเกินต่อจาน", "รายรับก่อน VAT ที่ยังไม่ปัด − ต้นทุนรวม (ข้อ 13)", lambda: f"ROUND({given('ราคาหน้าร้าน')}/(1+{given('VAT')}/100)-{A(13)},2)", r2(net - total), "0.00", "บาท", PRICE, "129.9065 − 56.79 = 73.12"),
            (15, "ถ้าร้านไม่จด VAT: Food cost %", "ต้นทุนอาหาร ÷ ราคาขายเต็ม × 100", lambda: f"ROUND({A(9)}/{given('ราคาหน้าร้าน')}*100,2)", r2(food / g["ราคาหน้าร้าน"] * 100), "0.00", "%", PRICE, "50.95 ÷ 139 × 100 = 36.65"),
            (16, "เดลิเวอรี: รายรับก่อน VAT", "ราคารวม VAT ÷ 1.07", lambda: f"ROUND({given('ราคาเดลิเวอรี')}/(1+{given('VAT')}/100),2)", r2(net_d), "0.00", "บาท", PRICE, "179 ÷ 1.07 = 167.29"),
            (17, "เดลิเวอรี: Food cost %", "ต้นทุนอาหาร ÷ รายรับก่อน VAT ที่ยังไม่ปัด × 100 (ยังไม่หัก GP)", lambda: f"ROUND({A(9)}/({given('ราคาเดลิเวอรี')}/(1+{given('VAT')}/100))*100,2)", r2(food / net_d * 100), "0.00", "%", PRICE, "50.95 ÷ 167.2897 × 100 = 30.46"),
            (18, "เดลิเวอรี: ค่า GP", "ยอดที่ลูกค้าจ่าย × 30%", lambda: f"ROUND({given('ราคาเดลิเวอรี')}*{given('GP เดลิเวอรี')}/100,2)", r2(gp), "0.00", "บาท", PRICE, "179 × 30% = 53.70"),
            (19, "เดลิเวอรี: กำไรส่วนเกินต่อจาน", "รายรับก่อน VAT ที่ยังไม่ปัด − GP − ต้นทุนรวม − ค่ากล่อง", lambda: f"ROUND({given('ราคาเดลิเวอรี')}/(1+{given('VAT')}/100)-{given('ราคาเดลิเวอรี')}*{given('GP เดลิเวอรี')}/100-{A(13)}-{given('ค่ากล่องเดลิเวอรี')},2)", r2(net_d - gp - total - g["ค่ากล่องเดลิเวอรี"]), "0.00", "บาท", PRICE, "167.2897 − 53.70 − 56.79 − 5 = 51.80"),
        ]),
        ("ตอนที่ 3 ซื้อจริง ขายจริง แล้วสต็อกและต้นทุนต้องตรง", [
            (20, "ต้นทุนเฉลี่ยกุ้งหลังรับเข้า 2 ใบ", "เงินที่จ่ายทั้งหมด ÷ จำนวนที่รับทั้งหมด", lambda: f"ROUND(({receipt('C', 0)}*{receipt('D', 0)}+{receipt('C', 1)}*{receipt('D', 1)})/({receipt('C', 0)}+{receipt('C', 1)}),6)", avg, "0.000000", "บาท/กรัม", ACTUAL, "(1,400 + 1,500) ÷ 10,000 = 0.29"),
            (21, "ต้นทุนอาหารต่อจาน จากต้นทุนซื้อจริง", "คิดแบบข้อ 9 แต่ใช้ต้นทุนกุ้งจากข้อ 20", lambda: f"ROUND(({A(1)}*{A(20)}+{A(4)}+{A(5)}+{A(6)})*(1+{given('Q-Factor')}/100),2)", food3, "0.00", "บาท", COST + " (เลือกฐาน ต้นทุนเฉลี่ยซื้อจริง ของสาขา)", "(38.86 + 4.00 + 4.50 + 2.50) × 1.05 = 52.353 ปัดเป็น 52.35"),
            (22, "Food cost % หน้าร้าน จากต้นทุนซื้อจริง", "ข้อ 21 ÷ รายรับก่อน VAT ที่ยังไม่ปัด × 100", lambda: f"ROUND({A(21)}/({given('ราคาหน้าร้าน')}/(1+{given('VAT')}/100))*100,2)", r2(food3 / net * 100), "0.00", "%", PRICE + " (เลือกฐาน ต้นทุนเฉลี่ยซื้อจริง ของสาขา)", "52.35 ÷ 129.9065 × 100 = 40.30"),
            (23, "กุ้งคงเหลือหลังขาย 3 จาน", "จำนวนที่รับทั้งหมด − (จำนวนตัดสต็อกต่อจาน × 3)", lambda: f"{receipt('C', 0)}+{receipt('C', 1)}-{A(1)}*{given('ขายหน้าร้าน')}", 10000 - sold * qty[SHRIMP], "#,##0", "กรัม", ACTUAL, "10,000 − (134 × 3) = 9,598"),
            (24, "ต้นทุนจริงของ 3 จาน", "ต้นทุนวัตถุดิบซื้อจริงต่อจาน × 3 (รายงานจริงไม่รวม Q-Factor)", lambda: f"ROUND(({A(1)}*{A(20)}+{A(4)}+{A(5)}+{A(6)})*{given('ขายหน้าร้าน')},2)", r2(sum(line3) * sold), "0.00", "บาท", ACTUAL, "49.86 × 3 = 149.58"),
            (25, "รายรับจริงก่อน VAT ของ 3 จาน", "139 × 3 ÷ 1.07 (ร้านที่ไม่จด VAT จะเห็น 417.00)", lambda: f"ROUND({given('ราคาหน้าร้าน')}*{given('ขายหน้าร้าน')}/(1+{given('VAT')}/100),2)", r2(g["ราคาหน้าร้าน"] * sold / vat), "0.00", "บาท", ACTUAL, "417 ÷ 1.07 = 389.72"),
        ]),
    ]


OUT.parent.mkdir(parents=True, exist_ok=True)
wb = xlsxwriter.Workbook(str(OUT))
wb.set_properties({"title": "BMS POS+ แบบฝึกคิดต้นทุนอาหาร", "author": "BMS POS+",
                   "comments": "ข้อมูลสมมติสำหรับฝึกคิดและเทียบผลกับ BMS POS+", "created": datetime.datetime(2026, 12, 30)})
wb.set_calc_mode("auto")
BASE = {"font_name": FONT, "font_size": 11, "valign": "vcenter"}
fmt = lambda **k: wb.add_format({**BASE, **k})
INK, ACCENT, SOFT, RULE = "#1F2933", "#0F766E", "#E6F4F1", "#CBD5E1"
title = fmt(bold=True, font_size=18, font_color=ACCENT)
sub = fmt(font_color="#475569", text_wrap=True, valign="top")
h2 = fmt(bold=True, font_size=13, font_color=ACCENT)
body = fmt(text_wrap=True, valign="top", font_color=INK)
head = fmt(bold=True, bg_color=ACCENT, font_color="#FFFFFF", border=1, border_color=RULE, text_wrap=True, align="center")
band = fmt(bold=True, bg_color=SOFT, font_color=ACCENT, border=1, border_color=RULE)
CELL = {"border": 1, "border_color": RULE}
cell = fmt(**CELL, text_wrap=True, indent=1)
center = fmt(**CELL, align="center")
small = fmt(**CELL, text_wrap=True, indent=1, font_size=10, font_color="#475569")
num = lambda f, **k: fmt(**CELL, num_format=f, align="right", **k)
YELLOW, BLUE = "#FFF7CC", "#DCEBFF"
good = wb.add_format({"font_color": "#166534", "bg_color": "#DCFCE7"})
wrong = wb.add_format({"font_color": "#991B1B", "bg_color": "#FEE2E2"})


def sheet(name: str, widths: list[float], landscape=True, protect=True):
    ws = wb.add_worksheet(name)
    for i, w in enumerate(widths):
        ws.set_column(i, i, w)
    ws.hide_gridlines(2)
    ws.set_paper(9)
    if landscape:
        ws.set_landscape()
    ws.fit_to_pages(1, 1)
    ws.set_margins(0.4, 0.4, 0.5, 0.5)
    if protect:  # no password: it only stops an accidental overwrite
        ws.protect("", {"format_columns": True, "format_rows": True})
    return ws


def formula(ws, ref, text, style, value):
    ws.write_formula(ref, "=" + text, style, float(value) if isinstance(value, (F, int)) else value)


# ---- start -------------------------------------------------------------------------------
ws = sheet(START, [5, 96], landscape=False)
ws.write("A1", "แบบฝึกคิดต้นทุนอาหาร แล้วเทียบกับ BMS POS+", title)
ws.set_row(0, 30)
ws.merge_range("A2:B2", "คิดเองก่อนด้วยเครื่องคิดเลข แล้วกรอกข้อมูลชุดเดียวกันใน BMS ผลต้องตรงกันทุกข้อ ใช้ข้าวผัดกุ้งหนึ่งจานเป็นตัวอย่าง", sub)
ws.set_row(1, 34)
row = 3
for heading, lines in [
    ("ทำตามนี้", [
        f"เปิดชีต “{TASK}” ดูราคาวัตถุดิบ สูตร และราคาขาย",
        f"เปิดชีต “{WORK}” คิดเอง แล้วกรอกคำตอบในช่องสีเหลือง ช่องผลตรวจจะบอกทันทีว่าตรงหรือไม่",
        f"ข้อไหนไม่ตรง เปิดชีต “{KEY}” ดูวิธีคิดทีละขั้น คลิกที่คำตอบจะเห็นสูตร Excel จริง",
        f"นำเข้าไฟล์นี้ใน BMS ตามขั้นตอนท้ายชีต “{TASK}” แล้วพิมพ์ตัวเลขที่ BMS แสดงลงช่องสีฟ้า",
        f"แก้ตัวเลขหรือเปลี่ยนเป็นเมนูของร้านในชีต “{OWN}” แล้วนำเข้าอีกครั้ง BMS จะตรวจทุกช่องและเทียบผลให้ก่อนบันทึก",
    ]),
    ("กติกาการปัดเศษ (BMS ใช้แบบเดียวกัน)", [
        "จำนวนตัดสต็อกปัดขึ้นเป็นหน่วยเต็มเสมอ เช่น 133.33 เป็น 134",
        "เงินรวมให้ครบก่อน แล้วปัดเป็นสตางค์ครั้งเดียว ครึ่งสตางค์ปัดขึ้น",
        "ราคาขั้นต่ำเพื่อถึงเป้า ปัดขึ้นเป็นสตางค์เสมอ เพื่อไม่ให้เกินเป้า",
    ]),
    ("ควรรู้ก่อนลองใน BMS", [
        "ใช้ร้านทดลองหรือร้านที่ยังไม่เปิดขาย ตอนที่ 3 มีการรับของและขายจริง ยอดจะเข้าไปอยู่ในรายงานของร้านนั้น",
        "ตอนที่ 1 และ 2 เป็นการคำนวณเพื่อวางแผน ไม่ตัดสต็อกและไม่เปลี่ยนราคาขาย",
        "BMS รับต้นทุนต่อหน่วยทศนิยมไม่เกิน 2 ตำแหน่ง ของกิโลละ 45 บาท (กรัมละ 0.045) จึงต้องปัดก่อนกรอก ชีตเมนูของคุณจะเตือนและบอกว่าคลาดเท่าไร",
        "ราคา Yield และ Q-Factor ทั้งหมดเป็นข้อมูลสมมติ ไม่ใช่ค่ามาตรฐาน ร้านต้องชั่งและดูบิลของตัวเอง",
        f"BMS นำเข้าเฉพาะชีต “{OWN}” อย่าเปลี่ยนชื่อชีต หัวตาราง หรือตำแหน่งช่อง",
        "ชีตล็อกไว้กันพิมพ์ทับ ไม่มีรหัสผ่าน ปลดได้ที่ Review → Unprotect Sheet",
    ]),
]:
    ws.write(row, 0, heading, h2)
    row += 1
    for i, text in enumerate(lines, 1):
        ws.write(row, 0, i if heading == "ทำตามนี้" else "•", fmt(align="center", valign="top", bold=True, font_color=ACCENT))
        ws.write(row, 1, text, body)
        ws.set_row(row, 34 if len(text) > 88 else 19)
        row += 1
    row += 1
ws.write(row, 0, "", fmt(bg_color=YELLOW, border=1, border_color=RULE))
ws.write(row, 1, "ช่องที่คุณกรอกคำตอบหรือข้อมูลของคุณ", body)
ws.write(row + 1, 0, "", fmt(bg_color=BLUE, border=1, border_color=RULE))
ws.write(row + 1, 1, "ช่องที่คุณพิมพ์ตัวเลขที่เห็นใน BMS", body)

# ---- task --------------------------------------------------------------------------------
ws = sheet(TASK, [22, 30, 14, 15, 13, 17, 34])
ws.write("A1", "โจทย์: ข้าวผัดกุ้ง 1 จาน", title)
ws.set_row(0, 30)
ws.merge_range("A2:G2", "ข้อมูลสมมติทั้งหมด สูตรนี้ทำครั้งละ 1 จาน", sub)
ws.write("A4", "วัตถุดิบต่อจาน", h2)
for c, text in enumerate(["SKU", "วัตถุดิบ", "หน่วย", "ใช้ได้จริง", "Yield %", "ต้นทุนต่อหน่วย (บาท)", "หมายเหตุ"]):
    ws.write(4, c, text, head)
ws.set_row(4, 32)
notes = ["ซื้อทั้งตัว แกะแล้วเหลือเนื้อ 60%", "ไม่ต้องตัดแต่ง", "ไม่ต้องตัดแต่ง", "ตัดโคนและใบเสียแล้วเหลือ 80%"]
for i, (sku, name, unit, usable, yld, cost) in enumerate(ITEMS):
    r = ITEM_ROW - 1 + i
    ws.write(r, 0, sku, cell); ws.write(r, 1, name, cell); ws.write(r, 2, unit, center)
    ws.write(r, 3, usable, num("0"))
    ws.write(r, 4, yld if yld else "–", num("0")); ws.write(r, 5, float(cost), num("0.00")); ws.write(r, 6, notes[i], small)
ws.write(GIVEN_ROW - 3, 0, "ข้อมูลอื่น", h2)
for a, b, text in ((0, 1, "รายการ"), (3, 4, "หน่วย"), (5, 6, "หมายเหตุ")):
    ws.merge_range(GIVEN_ROW - 2, a, GIVEN_ROW - 2, b, text, head)
ws.write(GIVEN_ROW - 2, 2, "ค่า", head)
for i, (name, value, unit, f, note) in enumerate(GIVEN):
    r = GIVEN_ROW - 1 + i
    ws.merge_range(r, 0, r, 1, name, cell)
    ws.write(r, 2, value, num(f))
    ws.merge_range(r, 3, r, 4, unit, cell)
    ws.merge_range(r, 5, r, 6, note, small)
ws.write(RECEIPT_ROW - 3, 0, "ของที่ซื้อเข้า (ใช้ในตอนที่ 3) เริ่มจากสต็อก 0", h2)
for c, text in enumerate(["SKU", "วัตถุดิบ", "จำนวนรับ", "บาทต่อหน่วย", "รวม (บาท)"]):
    ws.write(RECEIPT_ROW - 2, c, text, head)
ws.merge_range(RECEIPT_ROW - 2, 5, RECEIPT_ROW - 2, 6, "ใบสั่งซื้อ", head)
for i, (index, amount, cost, note) in enumerate(RECEIPTS):
    r = RECEIPT_ROW - 1 + i
    ws.write(r, 0, ITEMS[index][0], cell); ws.write(r, 1, ITEMS[index][1], cell)
    ws.write(r, 2, amount, num("#,##0")); ws.write(r, 3, float(cost), num("0.00"))
    formula(ws, f"E{r + 1}", f"C{r + 1}*D{r + 1}", num("#,##0.00"), amount * d(cost))
    ws.merge_range(r, 5, r, 6, note, small)
r = RECEIPT_ROW + len(RECEIPTS)
ws.write(r, 0, "กรอกข้อมูลชุดนี้ใน BMS", h2)
steps = [
    "รูปแบบสต็อก → เปิดความสามารถ สูตร (ถ้ายังไม่เปิด) → นำเข้าสูตรจาก Excel → เลือกไฟล์นี้ทั้งไฟล์",
    f"BMS อ่านชีต “{OWN}” ตรวจทุกช่อง แล้วเทียบผลกับไฟล์ เมื่อตรงทุกบรรทัด กดยืนยัน จะได้วัตถุดิบ 4 รายการ เมนู และสูตร เป็นฉบับร่าง",
    "เปิดสูตร DEMO-FC-FRIEDRICE เพิ่มค่าแรง 5 และ 60 · ไฟฟ้า 0 และ 0 · แก๊ส 0.028 และ 30 ใส่ที่มาว่า “แบบฝึก” ทุกช่อง แล้วบันทึก (ไฟล์นำเข้าไม่มีค่าแรงและแก๊ส)",
    "กางแถวสูตร กด ต้นทุนประมาณการสูตร เทียบข้อ 3 ถึง 9 และข้อ 13",
    "กด จำลองราคาและจุดคุ้มทุน ใส่ที่มาว่า “แบบฝึก” แล้วเพิ่ม 3 สถานการณ์: 139 ราคารวม VAT 7 · 139 ไม่มี VAT ขาย · 179 ราคารวม VAT 7, GP 30 ฐานยอดลูกค้าจ่ายรวม VAT, ต้นทุนผันแปรเพิ่ม 5 ใส่เป้า Food cost 35 ทุกสถานการณ์ แล้วเทียบข้อ 10 ถึง 19",
    "ตอนที่ 3: สร้างใบสั่งซื้อและรับของเข้าสาขาเดียวกันตามตารางด้านบน กุ้งต้องแยก 2 ใบ แล้วเทียบข้อ 20 ถึง 22 โดยเลือกฐานต้นทุนของสาขานั้น",
    "เปิดขายเมนู แล้วขาย DEMO-FC-FRIEDRICE 3 จานที่ POS ของสาขานั้น ไม่ใส่ส่วนลดหรือตัวเลือกเสริม แล้วเทียบข้อ 23 ถึง 25",
]
for i, text in enumerate(steps, 1):
    ws.write(r + i, 0, f"ขั้นที่ {i}", fmt(**CELL, bold=True, font_color=ACCENT, align="center"))
    ws.merge_range(r + i, 1, r + i, 6, text, cell)
    ws.set_row(r + i, 52 if len(text) > 190 else 36 if len(text) > 95 else 21)

# ---- answers (laid out first, because the exercise sheet points at it) ---------------------
sections = questions()
row = 4
for _, rows in sections:
    row += 1
    for q in rows:
        ANSWER_ROW[q[0]] = row + 1
        row += 1
work = sheet(WORK, [6, 32, 40, 14, 14, 13, 13, 46])
key = sheet(KEY, [6, 34, 56, 15, 11, 50])
key.write("A1", "เฉลยทีละขั้น", title); key.set_row(0, 30)
key.merge_range("A2:F2", "คอลัมน์คำตอบเป็นสูตร Excel จริง คลิกที่ช่องเพื่อดูว่าคิดจากช่องไหน", sub)
for c, text in enumerate(["ข้อ", "สิ่งที่คิด", "วิธีคิด", "คำตอบ", "หน่วย", "ดูใน BMS ที่"]):
    key.write(3, c, text, head)
work.write("A1", "คิดมือ แล้วเทียบกับ BMS", title); work.set_row(0, 30)
for c, text in enumerate(["ข้อ", "โจทย์", "วิธีคิด", "คุณคิดได้", "BMS แสดง", "ผลของคุณ", "ผลของ BMS", "ดูใน BMS ที่"]):
    work.write(3, c, text, head)
work.freeze_panes(4, 2); key.freeze_panes(4, 2)
first, last = min(ANSWER_ROW.values()), max(ANSWER_ROW.values())
row = 4
for heading, rows in sections:
    key.merge_range(row, 0, row, 5, heading, band); work.merge_range(row, 0, row, 7, heading, band)
    row += 1
    for n, name, how, text, value, f, unit, where, worked in rows:
        key.write(row, 0, n, center); key.write(row, 1, name, cell); key.write(row, 2, worked, cell)
        formula(key, f"D{row + 1}", text(), num(f, bold=True, bg_color=SOFT), value)
        key.write(row, 4, unit, center); key.write(row, 5, where, small)
        work.write(row, 0, n, center); work.write(row, 1, f"{name} ({unit})", cell); work.write(row, 2, how, small)
        for col, colour in ((3, YELLOW), (4, BLUE)):
            work.write_blank(row, col, None, num(f, bg_color=colour, locked=False))
        for source, target_col in (("D", "F"), ("E", "G")):
            ref = f"{source}{row + 1}"
            formula(work, f"{target_col}{row + 1}", f'IF({ref}="","รอกรอก",IF(ISNUMBER({ref}),IF(ABS({ref}-\'{KEY}\'!$D${row + 1})<0.000001,"ตรง","ไม่ตรง"),"ใส่ตัวเลข"))', center, "รอกรอก")
        work.write(row, 7, where, small)
        for s in (key, work):
            s.set_row(row, 30)
        row += 1
count = len(ANSWER_ROW)
for col, label in (("F", "คุณ"), ("G", "BMS")):
    formula(work, f"{col}2", f'COUNTIF({col}{first}:{col}{last},"ตรง")&"/{count}"', fmt(bold=True, align="center", font_size=13, font_color=ACCENT), f"0/{count}")
work.merge_range("A2:C2", "กรอกช่องเหลืองด้วยคำตอบของคุณ และช่องฟ้าด้วยตัวเลขที่ BMS แสดง ใส่ทศนิยมตามที่เห็น", sub)
work.merge_range("D2:E2", "ตรงแล้ว", fmt(align="right", bold=True))
work.conditional_format(f"F{first}:G{last}", {"type": "cell", "criteria": "==", "value": '"ตรง"', "format": good})
work.conditional_format(f"F{first}:G{last}", {"type": "cell", "criteria": "==", "value": '"ไม่ตรง"', "format": wrong})
work.conditional_format(f"F{first}:G{last}", {"type": "cell", "criteria": "==", "value": '"ใส่ตัวเลข"', "format": wrong})
work.repeat_rows(3); key.repeat_rows(3)

# ---- your own menu: the only sheet BMS imports ----------------------------------------------
# apps/web/lib/bms/recipeWorkbook.ts reads these positions. Moving a cell needs a new VERSION on both sides.
VERSION = "BMS-RECIPE-1"
ws = sheet(OWN, [24, 28, 11, 11, 11, 12, 12, 12, 13, 13, 13, 12])
ws.write("A1", "เมนูของคุณ: แก้ช่องเหลือง แล้วนำเข้า BMS", title); ws.set_row(0, 30)
ws.write("L1", VERSION, fmt(font_size=9, font_color="#64748B", align="right"))
ws.merge_range("A2:L2", "ใส่ข้าวผัดกุ้งไว้ให้เป็นตัวอย่าง ผลจึงเท่ากับชีตเฉลย เปลี่ยนตัวเลขหรือเปลี่ยนเป็นเมนูของร้านได้ แถวที่ไม่ใช้ให้ปล่อยว่างทั้งแถว "
               "อัปโหลดไฟล์นี้ที่ BMS → รูปแบบสต็อก → นำเข้าสูตรจาก Excel", sub)
ws.set_row(1, 34)
for c, text in enumerate(["SKU", "วัตถุดิบ", "หน่วย", "ใช้ได้จริง", "Yield % (ว่าง = 100)", "จำนวนตัดสต็อก", "ราคาที่ซื้อ (บาท)", "ได้กี่หน่วย",
                          "ต้นทุนจริงต่อหน่วย", "ต้นทุนใน BMS", "ต้นทุนในสูตร", "ปัดแล้วคลาด"]):
    ws.write(3, c, text, head)
ws.set_row(3, 48)
own = [(sku, name, unit, usable, yld, *buy) for (sku, name, unit, usable, yld, _), buy in zip(ITEMS, [(280, 1000), (40, 1000), (135, 30), (50, 1000)])]
O1, ON = 5, 16
own_total = own_exact = F(0)
free = lambda f, **k: num(f, bg_color=YELLOW, locked=False, **k)
text_in = fmt(**CELL, bg_color=YELLOW, locked=False, num_format="@")
for r in range(O1, ON + 1):
    data = own[r - O1] if r - O1 < len(own) else None
    styles = [text_in, text_in, fmt(**CELL, bg_color=YELLOW, locked=False, align="center"), free("#,##0.######"), free("0.##"), free("#,##0.00"), free("#,##0.##")]
    for c, value, style in zip((0, 1, 2, 3, 4, 6, 7), data or [None] * 7, styles):
        ws.write(r - 1, c, value, style)
    ready = f'OR(D{r}="",G{r}="",H{r}="")'
    vals = [""] * 5
    if data:
        _, _, _, usable, yld, price, units = data
        n, real = math.ceil(F(usable) * 100 / (yld or 100)), F(price, units)
        entered = r2(real)
        own_total += n * entered; own_exact += n * real
        vals = [n, real, entered, r2(n * entered), r2((entered / real - 1) * 100) / 100]
    formula(ws, f"F{r}", f'IF(D{r}="","",ROUNDUP(ROUND(D{r}*100/IF(E{r}="",100,E{r}),6),0))', num("#,##0"), vals[0])
    formula(ws, f"I{r}", f'IF({ready},"",G{r}/H{r})', num("0.000000"), vals[1])
    formula(ws, f"J{r}", f'IF({ready},"",ROUND(ROUND(G{r}/H{r},9),2))', num("0.00", bold=True), vals[2])
    formula(ws, f"K{r}", f'IF({ready},"",ROUND(F{r}*J{r},2))', num("#,##0.00"), vals[3])
    formula(ws, f"L{r}", f'IF({ready},"",IF(I{r}=0,0,ROUND(J{r}/I{r}-1,4)))', num("+0.0%;-0.0%;0.0%"), vals[4])
ws.conditional_format(f"L{O1}:L{ON}", {"type": "formula", "criteria": f'=AND(L{O1}<>"",ABS(N(L{O1}))>0.01)', "format": wrong})
def rule(cells, what, criteria, message, **values):
    ws.data_validation(cells, {"validate": what, "criteria": criteria, "ignore_blank": True, "error_title": "ค่าไม่ถูกต้อง", "error_message": message, **values})
UNITS = ["กรัม", "มิลลิลิตร", "ฟอง", "ชิ้น"]
ws.data_validation(f"C{O1}:C{ON}", {"validate": "list", "source": UNITS, "error_title": "ค่าไม่ถูกต้อง", "error_message": "เลือก กรัม มิลลิลิตร ฟอง หรือ ชิ้น"})
rule(f"D{O1}:D{ON}", "decimal", ">", "ใส่จำนวนมากกว่า 0", value=0)
rule(f"E{O1}:E{ON}", "decimal", "between", "ใส่มากกว่า 0 ถึง 100 เช่น 60 ถ้าไม่ตัดแต่งให้เว้นว่าง", minimum=0.01, maximum=100)
rule(f"G{O1}:G{ON}", "decimal", ">=", "ใส่ราคาที่จ่ายจริง ตั้งแต่ 0 บาท", value=0)
rule(f"H{O1}:H{ON}", "decimal", ">", "ใส่จำนวนหน่วยที่ได้ มากกว่า 0", value=0)
ws.write("A18", "ข้อมูลเมนู", h2)
OWN_INPUTS = [("SKU เมนู", MENU[0], text_in), ("ชื่อเมนู", MENU[1], text_in), ("ได้กี่จานต่อรอบสูตร", 1, free("#,##0")), ("Q-Factor %", 5, free("0.##")),
              ("ราคาขายต่อจาน (บาท)", 139, free("#,##0.00")), ("VAT ในราคา", "รวม VAT", fmt(**CELL, bg_color=YELLOW, locked=False, align="right")),
              ("VAT %", 7, free("0.##")), ("เป้า Food cost %", 35, free("0.##"))]
for i, (label, value, style) in enumerate(OWN_INPUTS):
    ws.write(18 + i, 0, label, cell); ws.write(18 + i, 1, value, style)
rule("B21", "integer", ">", "ใส่จำนวนเต็มมากกว่า 0", value=0)
rule("B22", "decimal", "between", "ใส่ 0 ถึง 100", minimum=0, maximum=100)
rule("B23", "decimal", ">", "ใส่ราคามากกว่า 0", value=0)
ws.data_validation("B24", {"validate": "list", "source": ["รวม VAT", "ไม่มี VAT"]})
rule("B25", "decimal", "between", "ใส่ 0 ถึง 100", minimum=0, maximum=100)
rule("B26", "decimal", "between", "ใส่มากกว่า 0 ถึง 100", minimum=0.01, maximum=100)
ws.merge_range("E18:H18", "ผลลัพธ์", head)
for c, text in ((8, "คำตอบ"), (9, "BMS แสดง"), (10, "ผลเทียบ")):
    ws.write(17, c, text, head)
own_food, own_net = r2(own_total * F(105, 100)), F(139) / F(107, 100)
VATX = 'IF(B24="รวม VAT",1+B25/100,1)'
# The inner ROUND removes binary noise, so an exact half cent rounds up as it does in BMS.
half = lambda x: f"ROUND(ROUND({x},8),2)"
exact = "+".join(f"N(F{r})*N(I{r})" for r in range(O1, ON + 1))
results = [
    ("รวมวัตถุดิบต่อรอบสูตร (บาท)", f"ROUND(SUM(K{O1}:K{ON}),2)", r2(own_total), "#,##0.00"),
    ("Q-Factor ต่อรอบสูตร (บาท)", half("I19*B22/100"), r2(own_total * 5 / 100), "#,##0.00"),
    ("ต้นทุนอาหารต่อจาน (บาท)", half("I19*(1+B22/100)/B21"), own_food, "#,##0.00"),
    ("รายรับก่อน VAT ต่อจาน (บาท)", half(f"B23/{VATX}"), r2(own_net), "#,##0.00"),
    ("Food cost %", half(f"I21/(B23/{VATX})*100"), r2(own_food / own_net * 100), "0.00"),
    ("ราคาขั้นต่ำเพื่อถึงเป้า (บาท)", f"MAX(0.01,ROUNDUP(ROUND(I21/(B26/100)*{VATX},6),2))", up2(own_food / F(35, 100) * F(107, 100)), "#,##0.00"),
    # Unrounded unit costs: usable for judging whether the 2-decimal limit matters for this menu.
    ("Food cost % ถ้าไม่ปัดต้นทุนต่อหน่วย", half(f"({exact})*(1+B22/100)/B21/(B23/{VATX})*100"), r2(own_exact * F(105, 100) / own_net * 100), "0.00"),
]
for i, (label, text, value, f) in enumerate(results):
    r = 19 + i
    ws.merge_range(r - 1, 4, r - 1, 7, label, cell)
    formula(ws, f"I{r}", text, num(f, bold=True, bg_color=SOFT), value)
    if i < len(results) - 1:
        ws.write_blank(r - 1, 9, None, num(f, bg_color=BLUE, locked=False))
        formula(ws, f"K{r}", f'IF(J{r}="","รอกรอก",IF(ABS(J{r}-I{r})<0.000001,"ตรง","ไม่ตรง"))', center, "รอกรอก")
    else:
        ws.merge_range(r - 1, 9, r - 1, 10, "BMS ไม่แสดงค่านี้", small)
ws.conditional_format("K19:K24", {"type": "cell", "criteria": "==", "value": '"ตรง"', "format": good})
ws.conditional_format("K19:K24", {"type": "cell", "criteria": "==", "value": '"ไม่ตรง"', "format": wrong})
ws.merge_range("A28:L28", "BMS เก็บต้นทุนต่อหน่วย 2 ตำแหน่ง ช่อง “ปัดแล้วคลาด” เป็นสีแดงเมื่อต่างจากราคาซื้อจริงเกิน 1% เช่น ข้าวกิโลละ 45 บาท = กรัมละ 0.045 จะเก็บเป็น 0.05 "
               "แถวสุดท้ายของผลลัพธ์บอกว่าการปัดทำให้ Food cost % เปลี่ยนเท่าไร", sub)
ws.set_row(27, 34)

wb.close()
print(f"wrote {OUT} ({OUT.stat().st_size:,} bytes)")
