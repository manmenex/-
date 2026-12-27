import { parseBaht } from '../core/money';
import { splitLineTotal } from './itemEntry';
import type { Money } from '../core/types';

/**
 * receipt.ts — แกะใบเสร็จที่ OCR อ่านมาเป็นชื่อร้าน + รายการ + ค่าธรรมเนียม
 *
 * บทเรียนจากใบเสร็จจริงใบแรกที่เอามาลอง (ใบกำกับภาษีของบริษัท หลายคอลัมน์):
 * อ่านแบบ "เอาตัวเลขตัวท้ายของบรรทัด" ใช้ไม่ได้ เพราะใบเสร็จเป็นตาราง
 * บรรทัดหนึ่งมีทั้งรหัสสินค้า จำนวน ราคาต่อหน่วย และยอดสุทธิ
 * และข้อความคนละคอลัมน์ก็ถูกรวมมาเป็นบรรทัดเดียวได้ ("Reference" กับ "รวมเงิน")
 *
 * จึงเปลี่ยนมาใช้ตำแหน่ง x ของคำ หาคอลัมน์ยอดเงินก่อน แล้วค่อยอ่านเฉพาะคอลัมน์นั้น
 *
 * อีกอย่างที่ได้จากใบจริง: ยอดรายการบวกกันแล้วเท่ากับยอดรวมพอดีเสมอ
 * ใช้ข้อนี้หาว่ารายการจบตรงไหนได้เลยโดยไม่ต้องพึ่งคำว่า "รวม"
 * ซึ่งสำคัญมาก เพราะ OCR อ่านคำว่า "รวมเงิน" เพี้ยนเป็น "Reference th" ได้
 *
 * ทุกอย่างที่ออกจากที่นี่ยังเป็น "ข้อเสนอ" ผู้ใช้ต้องกดยืนยันก่อนเสมอ
 */

export interface ReceiptWord {
  text: string;
  x0: number;
  x1: number;
}

export interface ReceiptLine {
  text: string;
  /** ตำแหน่งแนวตั้งบนรูป ใช้เรียงบรรทัดจากบนลงล่าง */
  y: number;
  /** คำพร้อมตำแหน่งแนวนอน ไม่มีก็ได้ จะถอยไปอ่านแบบข้อความเรียงแทน */
  words?: ReceiptWord[];
  /** ความมั่นใจของ OCR บรรทัดนี้ 0-100 ไม่ใส่มา = ไม่ประเมิน */
  confidence?: number;
  /** ความสูงของบรรทัด ใช้ดูว่าผลอ่านสองรอบพูดถึงบรรทัดเดียวกันไหม */
  height?: number;
}

/**
 * เติมบรรทัดที่รอบแรกข้ามไป ด้วยผลจากรอบที่สอง
 *
 * โหมดอ่านแบบเป็นตารางให้ชื่อกับราคาอยู่บรรทัดเดียวกันดี แต่ชอบทิ้งบรรทัดยอดรวม
 * ที่อยู่ติดเส้นประทั้งบรรทัด ส่วนโหมดกระจายเห็นครบแต่แยกชื่อกับราคาเป็นคนละก้อน
 * จึงใช้รอบแรกเป็นหลัก แล้วเอาจากรอบสองเฉพาะบริเวณที่รอบแรกไม่มีอะไรเลย
 */
export function fillMissingLines(base: ReceiptLine[], extra: ReceiptLine[]): ReceiptLine[] {
  const heights = base.map((line) => line.height ?? 0).filter((height) => height > 0);
  if (heights.length === 0) return base;
  const usual = heights.sort((a, b) => a - b)[heights.length >> 1];

  const rows: ReceiptLine[] = [];
  const missing = extra
    .filter((line) => base.every((known) => Math.abs(known.y - line.y) > usual * 0.7))
    .sort((a, b) => a.y - b.y);
  for (const line of missing) {
    const row = rows[rows.length - 1];
    if (!row || line.y - row.y > usual * 0.7) {
      rows.push({ ...line, words: [...(line.words ?? [])] });
      continue;
    }
    row.words = [...row.words!, ...(line.words ?? [])].sort((a, b) => a.x0 - b.x0);
    row.text = row.words.map((word) => word.text).join(' ');
    row.confidence = Math.min(row.confidence ?? 100, line.confidence ?? 100);
  }
  return [...base, ...rows].sort((a, b) => a.y - b.y);
}

/**
 * เติมเลขจำนวนที่รอบแรกมองข้าม ด้วยผลอ่านอีกรอบของรูปเดียวกัน
 *
 * เลขตัวเดียวโดดๆ กลางบรรทัดเป็นสิ่งที่ตัวอ่านข้ามบ่อยที่สุด
 * เติมเฉพาะเลขนับ และเฉพาะตรงที่รอบแรกว่างอยู่ ห้ามแตะตัวเลขเงิน
 */
export function fillMissingCounts(base: ReceiptLine[], extra: ReceiptLine[]): ReceiptLine[] {
  return base.map((line) => {
    const words = line.words ?? [];
    const near = (line.height ?? 0) * 0.5;
    const found = extra
      .filter((other) => Math.abs(other.y - line.y) <= near)
      .flatMap((other) => other.words ?? [])
      .filter(
        (word) =>
          COUNT_WORD.test(word.text) &&
          words.every((known) => word.x1 < known.x0 || word.x0 > known.x1),
      );
    if (found.length === 0) return line;
    return { ...line, words: [...words, ...found].sort((a, b) => a.x0 - b.x0) };
  });
}

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPrice: Money;
  /** ยอดที่พิมพ์อยู่บนบรรทัดนั้นจริงๆ */
  lineTotal: Money;
  /**
   * ใบนี้มีช่องจำนวน แต่บรรทัดนี้อ่านเลขไม่เห็นหรือหารราคาไม่ลงตัว
   * จำนวนที่ใส่ให้จึงเป็นแค่ค่าตั้งต้น ยอดรวมตรวจให้ไม่ได้ ต้องให้คนดูกับใบจริง
   */
  quantityUnsure?: boolean;
}

export interface ParsedReceipt {
  shopName?: string;
  items: ReceiptItem[];
  /** เก็บเป็นค่าบวกเสมอ ผู้เรียกรู้อยู่แล้วว่ามันคือส่วนลด */
  discount?: Money;
  serviceCharge?: Money;
  vat?: Money;
  /** ยอดที่ต้องจ่ายจริงตามใบเสร็จ */
  total?: Money;
  /**
   * รายการที่แกะได้บวกกันแล้วตรงกับยอดบนใบเสร็จพอดีหรือไม่
   *
   * false = อ่านตกหรืออ่านเกินไปแน่ๆ หน้าจอต้องเตือนและห้ามติ๊กให้เองทั้งหมด
   * เป็นหลักเดียวกับที่บิลบล็อกการบันทึกเมื่อยอดไม่ตรง ไม่ปัดเศษกลบ
   */
  reconciled: boolean;
  /**
   * ความมั่นใจของ OCR (มัธยฐานรายบรรทัด 0-100)
   *
   * วัดจากของจริง: ใบที่อ่านได้ดีอยู่ที่ 73-94 ส่วนใบที่อ่านออกมาเป็นขยะอยู่ที่ 56-60
   * จำเป็นต้องมี เพราะเลขขยะบังเอิญบวกกันลงตัวได้ แล้วขึ้นว่า "ยอดตรงกัน"
   * ทั้งที่ยอดรวมเป็น 8,286,000 บาท — เจอมาแล้วตอนทดสอบ
   */
  confidence: number;
  /** ภาษีที่อ่านได้รวมอยู่ในราคาแล้ว ห้ามเอาไปบวกเพิ่ม */
  vatIncluded?: boolean;
  /**
   * คอลัมน์เลขสั้นๆ ของตารางรายการ ตรงตำแหน่งกับ items
   * บอกว่าตัวแกะตัดสินว่ามันคืออะไร ผู้ใช้สลับเองได้ถ้าตัดสินผิด
   */
  numberColumn?: { role: NumberRole; values: (number | null)[] };
}

/** เลขหน้ารายการคือ "จำนวนที่สั่ง" หรือ "ลำดับที่" */
export type NumberRole = 'quantity' | 'sequence';

/** ต่ำกว่านี้ถือว่าอ่านไม่ชัดพอจะเชื่อ */
export const MIN_CONFIDENCE = 65;

/** ตัวเลขที่หน้าตาเป็นจำนวนเงิน */
const AMOUNT_WORD = /^-?\d[\d,]*(?:\.\d{1,2})?$/;
/**
 * ใช้หาคอลัมน์เท่านั้น — เข้มกว่าเพราะต้องมีทศนิยมสองตำแหน่ง
 * ถ้าใช้ตัวหลวม รหัสสินค้า เลขโทรศัพท์ และ "1.2" ในชื่อสินค้าจะถูกนับเป็นคอลัมน์ด้วย
 */
const MONEY_WORD = /^-?\d[\d,]*\.\d{2}$/;
/** ตัวเลขท้ายบรรทัด ใช้เฉพาะตอนไม่มีตำแหน่งคำให้ดู */
const PRICE_AT_END = /(-?\d[\d,]*(?:\.\d{1,2})?)\s*(?:บาท|THB|฿)?\s*$/;

const HEADER_HINTS =
  /(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4})|\d{9,}|สาขา|โต๊ะ|เลขประจ|ผู้เสียภาษี|ใบเสร็จ|ใบกำกับ|ใบกํากับ|พนักงาน|แคชเชียร์|ที่อยู่|ถนน|หมู่|ตำบล|อำเภอ|จังหวัด|โทร|table|tel\.|receipt|invoice|cashier|branch|customer|zone/i;
const FOOTER_HINTS = /ขอบคุณ|โปรดเก็บ|thank|please keep/i;

/** หน่วยนับท้ายชื่อรายการ ตัดทิ้งได้ */
const TRAILING_UNIT = /\s+(pc|pcs|bg|pk|ea|set|box|kg|g|ชิ้น|ขวด|กล่อง|แพ็ค|ถุง|อัน)\.?$/i;

/**
 * `words` เทียบแบบขึ้นต้น ส่วน `suffix` เทียบแบบลงท้าย (ต้องเป็นคำเต็ม)
 *
 * ไม่เทียบท้ายคำกับทุกคำ เพราะจะไปโดนของที่ไม่ควรโดน
 * เช่น "Eat-In Total (incl GST)" ซึ่งเป็นยอดรวม ไม่ใช่บรรทัดภาษี
 * ใส่เฉพาะที่เจอบนใบจริงแล้วจำเป็นจริงๆ
 */
const SUMMARY: { kind: SummaryKind; words: string[]; suffix?: string[]; anywhere?: string[] }[] = [
  {
    kind: 'net',
    words: [
      'ยอดสุทธิ', 'รวมสุทธิ', 'รวมเงินสุทธิ', 'สุทธิ', 'รวมทั้งสิ้น',
      'grand total', 'net total', 'net amount', 'balance due', 'amount due', 'total due',
    ],
    anywhere: ['balance due', 'amount due', 'total due', 'grand total', 'net total'],
  },
  { kind: 'discount', words: ['ส่วนลด', 'ลดราคา', 'discount'], anywhere: ['discount'] },
  {
    kind: 'service',
    words: ['ค่าบริการ', 'เซอร์วิส', 'ค่าทิป', 'service charge', 'service', 'svc', 'gratuity', 'grat'],
    anywhere: ['service charge', 'gratuity'],
  },
  // "Sales Tax" "Sale Tax" ไม่ได้ขึ้นต้นด้วย tax
  { kind: 'vat', words: ['vat', 'ภาษีมูลค่าเพิ่ม', 'ภาษี', 'tax', 'gst'], suffix: ['tax'], anywhere: ['sales tax'] },
  {
    kind: 'payment',
    words: [
      'เงินสด', 'เงินทอน', 'ทอน', 'รับเงิน', 'บัตร', 'พร้อมเพย์', 'โอน',
      'cash', 'change', 'card', 'qr', 'tendered', 'visa', 'mastercard', 'debit', 'credit',
    ],
    // "Amount Tendered" ขึ้นต้นด้วย amount ซึ่งไปตรงกับยอดรวม ต้องจับที่ท้ายคำ
    suffix: ['tendered'],
  },
  /**
   * บรรทัดที่รู้ว่าคืออะไร แต่ไม่ใช่เงินของบิลนี้
   * ใบซูเปอร์มาร์เก็ตไทยมี "ประหยัดวันนี้" กับ "คะแนนสะสม" ต่อท้ายยอดรวม
   * ถ้าไม่รู้จัก มันจะกลายเป็นรายการสินค้าราคา 60.25 กับ 1,255 บาท
   */
  { kind: 'info', words: ['ประหยัด', 'คะแนนสะสม', 'คะแนน', 'แต้ม', 'points', 'you saved', 'savings'] },
  {
    kind: 'subtotal',
    words: ['ยอดรวมย่อย', 'รวมย่อย', 'subtotal', 'sub total', 'sub-total', 'taxable'],
    anywhere: ['subtotal', 'sub total', 'sub-total'],
  },
  {
    kind: 'sub',
    words: ['ยอดรวม', 'รวมเงิน', 'รวม', 'ทั้งหมด', 'total', 'amount', 'gross'],
    anywhere: ['total'],
  },
];
type SummaryKind =
  | 'net'
  | 'sub'
  | 'subtotal'
  | 'discount'
  | 'service'
  | 'vat'
  | 'payment'
  | 'info';

/**
 * บรรทัดที่บอกว่า "ภาษีรวมอยู่ในยอดแล้ว" ไม่ใช่ยอดที่ต้องบวกหรือยอดของบิล
 *
 * ใบเสร็จสิงคโปร์กับมาเลเซียเขียน "TOTAL INCLUDES GST OF 0.35"
 * ของไทยเขียน "ราคารวมภาษีมูลค่าเพิ่มแล้ว" ถ้าเอาไปนับเป็นยอดรวม
 * บิล 5.35 จะกลายเป็นบิล 0.35 ถ้าเอาไปบวกก็จะเกินไปอีก ต้องข้ามเฉยๆ
 */
const INCLUDED = /includ|รวมภาษี|ภาษีรวม|รวม\s?vat/i;
const NOT_INCLUDED = /\b(?:not|non|excl\w*)\b[\s-]*includ|exclud|ไม่รวม|ก่อนรวม|ยังไม่/i;
const TAX_WORD = /tax|vat|gst|ภาษี/i;
const CHARGE_WORD = /tax|vat|gst|ภาษี|service|gratuity|ค่าบริการ/i;

/**
 * ต้องมีคำว่าภาษีอยู่ด้วย และไม่ใช่ประโยคปฏิเสธ
 * "Gratuity Not Included" กับ "ชุดหมู (rice included)" เคยทำให้ภาษีหายไปทั้งใบ
 */
const saysTaxIncluded = (text: string) =>
  INCLUDED.test(text) && !NOT_INCLUDED.test(text) && TAX_WORD.test(text);

const saysChargeIncluded = (text: string) =>
  INCLUDED.test(text) && !NOT_INCLUDED.test(text) && CHARGE_WORD.test(text);

/** จำนวนรายการ ไม่ใช่จำนวนเงิน */
const ITEM_COUNT = /total\s+(?:items?|qty|quantity)|items?\s+(?:total|count)|(?:รวม|จำนวน)\s*\d*\s*(?:รายการ|ชิ้น)/i;

export function parseReceipt(lines: ReceiptLine[]): ParsedReceipt {
  const ordered = [...(lines ?? [])]
    .filter((line) => collapse(line?.text))
    .sort((a, b) => a.y - b.y);

  const columns = detectColumns(ordered);
  const parsed = columns ? parseByColumn(ordered, columns) : parseByText(ordered);
  parsed.shopName ??= findShopName(ordered);
  parsed.confidence = medianConfidence(ordered);
  return parsed;
}

// ── อ่านแบบรู้ตำแหน่งคอลัมน์ (ทางหลัก) ────────────────────────────────────

/**
 * ตำแหน่ง "ขอบขวา" ของคอลัมน์ตัวเลข ไม่ใช่ขอบซ้าย
 *
 * ตัวเลขเงินบนใบเสร็จชิดขวาเสมอ ขอบซ้ายจึงขยับตามจำนวนหลัก
 * วัดจากใบจริง: ขอบซ้ายกระจาย 1510-1726 (216px) จนแตกเป็นหลายคอลัมน์
 * แต่ขอบขวาอยู่ 1852-1863 (11px) เป็นคอลัมน์เดียวเป๊ะ
 */
interface Columns {
  /** ขอบขวาของคอลัมน์ยอดเงิน */
  amount: number;
  /** ขอบขวาของคอลัมน์ราคาต่อหน่วย ถ้ามี */
  unitPrice?: number;
  /** ขอบขวาของคอลัมน์จำนวนที่สั่ง ถ้าตรวจแล้วว่ามีจริง */
  quantity?: number;
  /** ขอบขวาของคอลัมน์ลำดับที่ ต้องตัดออกจากชื่อ แต่ห้ามเอาไปหารราคา */
  sequence?: number;
  /** คำในคอลัมน์เดียวกันต่างกันได้ไม่เกินนี้ (พิกเซล) คิดจากความกว้างของใบ */
  tolerance: number;
}

/** เลขจำนวนเต็มโดดๆ ไม่มีทศนิยม = ผู้สมัครเป็นคอลัมน์จำนวน */
const COUNT_WORD = /^\d{1,2}$/;
/** "x2" "2x" "2." "(2)" ก็คือเลขนับเหมือนกัน */
const DECORATED_COUNT = /^[(x×]?(\d{1,2})[.)x×]?$/i;

/** คอลัมน์จำนวนต้องโผล่ในรายการมากกว่าสัดส่วนนี้ จึงจะเชื่อว่าเป็นคอลัมน์จริง */
const COUNT_COVERAGE = 0.7;

/** และต้องหารยอดลงตัวมากกว่าสัดส่วนนี้ ของบรรทัดที่มันโผล่ */
const COUNT_DIVIDES = 0.8;

/** น้อยกว่านี้ไม่พอจะสรุปว่าเป็นคอลัมน์ เป็นแค่เลขที่บังเอิญอยู่ตรงนั้น */
const COUNT_MIN_ROWS = 3;

/**
 * ค่าสูงสุดของระยะเหลื่อมในคอลัมน์เดียวกัน ใช้กับใบที่กว้างตั้งแต่พันพิกเซล
 * รูปเล็กกว่านั้นต้องย่อตาม ไม่งั้นมันกินไปถึงคอลัมน์ข้างๆ แล้วชื่อรายการหายครึ่ง
 */
const COLUMN_TOLERANCE = 45;
const TOLERANCE_RATIO = 0.045;
const MIN_TOLERANCE = 14;

function toleranceOf(lines: ReceiptLine[]): number {
  let left = Infinity;
  let right = -Infinity;
  for (const line of lines) {
    for (const word of line.words ?? []) {
      left = Math.min(left, word.x0);
      right = Math.max(right, word.x1);
    }
  }
  if (!(right > left)) return COLUMN_TOLERANCE;
  return Math.min(COLUMN_TOLERANCE, Math.max(MIN_TOLERANCE, (right - left) * TOLERANCE_RATIO));
}

/** ตัวอักษรที่ OCR มักสลับกับตัวเลข บนกระดาษความร้อนที่หมึกจาง */
const DIGIT_LOOKALIKE: Record<string, string> = {
  O: '0', o: '0', C: '0', c: '0', D: '0', Q: '0', '(': '0', ')': '0', '[': '0', ']': '0',
  '\u0E50': '0', l: '1', I: '1', '|': '1', '!': '1', '\u0E51': '1',
};

/**
 * ซ่อมตัวอักษรที่ควรเป็นตัวเลข เฉพาะตำแหน่งที่รู้แน่ว่าต้องเป็นตัวเลข
 *
 * จากใบจริง: "80.00" อ่านมาเป็น "80.0C" และ "450.00" เป็น "450.0("
 * ตัวสุดท้ายของทศนิยมโดนบ่อยที่สุด เพราะหมึกบนกระดาษความร้อนจางตรงขอบ
 * ซ่อมเฉพาะตอนที่ส่วนหน้าเป็นรูปแบบเงินชัดเจนอยู่แล้ว จะได้ไม่ไปแตะชื่อสินค้า
 */
/**
 * สัญลักษณ์สกุลเงินที่ติดมาหน้าตัวเลข
 * ใบฝรั่งพิมพ์ "$21.69" ติดกันเป็นก้อนเดียว ซึ่งเดิมอ่านไม่ออกเลย
 * ทำให้บรรทัด "AMOUNT DUE: $21.69" หายไปทั้งบรรทัด แล้วรายงานยอดก่อนภาษีแทน
 */
const CURRENCY_MARK = /^[$\u20ac\u00a3\u00a5\u20a9\u0e3f\u20ab\u20b9]\s?/;

/** ตัดสัญลักษณ์สกุลเงินหน้าตัวเลขออก ส่วนที่เหลือค่อยเอาไปตรวจว่าเป็นเงินไหม */
export function stripCurrency(text: string): string {
  return text.replace(CURRENCY_MARK, '');
}

export function repairDigits(text: string): string {
  const slip = /^(-?\d[\d,]*\.\d?)([^\d])$/.exec(text);
  if (!slip) return text;
  const fixed = DIGIT_LOOKALIKE[slip[2]];
  return fixed === undefined ? text : slip[1] + fixed;
}

/**
 * เลขอ้างอิงยาวๆ ไม่มีทศนิยม = เลขที่บิล เลขโทรศัพท์ ไม่ใช่จำนวนเงิน
 * ใช้เกณฑ์เดียวกับตอนอ่านสลิปโอน (MAX_WHOLE_DIGITS ใน ocr.ts)
 * ไม่กล้าลดให้ต่ำกว่านี้ เพราะราคาจริงที่ OCR ทำทศนิยมหาย ("195.00" เป็น "19800")
 * ก็หน้าตาเหมือนกัน ตัดทิ้งไปจะกลายเป็นรายการหายเงียบๆ
 */
const MAX_WHOLE_DIGITS = 7;

export function isReferenceNumber(text: string): boolean {
  if (text.includes('.')) return false;
  return text.replace(/\D/g, '').length > MAX_WHOLE_DIGITS;
}

/**
 * หัวตารางรายการ เช่น "สินค้า  Qty  ราคารวม"
 * ทุกอย่างเหนือบรรทัดนี้คือหัวบิล เลขที่บิล เวลา เบอร์โทร ไม่ใช่รายการ
 * ซึ่งเป็นตัวที่ทำให้ผลรวมสะสมเพี้ยนจนหาจุดตัดรายการไม่เจอ
 */
function isTableHeader(text: string): boolean {
  // ภาษาไทยโดนซอยเป็น "จ ํ า น ว น" ต้องยุบช่องว่างก่อน ไม่งั้นไม่มีวันรู้จักหัวตาราง
  const lower = text.toLowerCase().replace(/\s+/g, '');
  if (ITEM_COUNT.test(text) || ITEM_COUNT.test(lower)) return false;
  const naming = /สินค้า|รายการ|description|item/.test(lower);
  const measuring = /ราคา|จำนวน|จํานวน|qty|quantity|amount|price|total|unit/.test(lower);
  return naming && measuring;
}

/** บรรทัดตัวเลือกย่อยของรายการข้างบน ขึ้นต้นด้วยขีดหรือจุด */
const MODIFIER_LINE = /^\s*[-\u2013\u2014\u2022*]/;

/**
 * หาคอลัมน์ยอดเงิน = กลุ่มตัวเลขที่อยู่ขวาสุดและเรียงตรงกันหลายบรรทัด
 * ต้องมีอย่างน้อยสองบรรทัดถึงจะนับเป็นคอลัมน์ ตัวเลขโดดๆ ตัวเดียวไม่ใช่
 */
function detectColumns(lines: ReceiptLine[]): Columns | null {
  const tolerance = toleranceOf(lines);
  const spots: number[] = [];
  for (const line of lines) {
    for (const word of line.words ?? []) {
      const money = stripCurrency(word.text);
      if (MONEY_WORD.test(money) && parseBaht(money)) spots.push(word.x1);
    }
  }
  if (spots.length < 2) return detectWholeColumns(lines, tolerance);

  const clusters = clusterPositions(spots, tolerance);
  const columns = clusters.filter((cluster) => cluster.count >= 2);
  if (columns.length === 0) return null;

  const amount = columns[columns.length - 1];
  const unitPrice = columns.length >= 2 ? columns[columns.length - 2] : undefined;
  return { amount: amount.center, unitPrice: unitPrice?.center, tolerance };
}

/** ราคาเต็มบาท ไม่มีทศนิยม เลขหลักเดียวมักเป็นจำนวนหรือลำดับ ไม่ใช่ราคา */
const WHOLE_MONEY = /^\d{1,3}(?:,\d{3})+$|^\d{2,6}$/;

/**
 * ร้านอาหารไทยจำนวนมากพิมพ์ราคาเต็มบาทไม่มีทศนิยม ("120" ไม่ใช่ "120.00")
 * ต้องมีเลขเรียงชิดขวาอย่างน้อยสามบรรทัด จึงจะเชื่อว่าเป็นคอลัมน์เงิน
 */
function detectWholeColumns(lines: ReceiptLine[], tolerance: number): Columns | null {
  const found: { line: ReceiptLine; x: number; value: number }[] = [];
  for (const line of lines) {
    for (const word of line.words ?? []) {
      const text = stripCurrency(word.text);
      if (!WHOLE_MONEY.test(text)) continue;
      const value = parseBaht(text);
      if (value) found.push({ line, x: word.x1, value });
    }
  }
  const columns = clusterPositions(found.map((entry) => entry.x), tolerance).filter(
    (cluster) => cluster.count >= COUNT_MIN_ROWS,
  );
  const amount = columns[columns.length - 1];
  if (!amount) return null;

  // คอลัมน์ถัดมาเป็นราคาต่อหน่วยจริงก็ต่อเมื่อหารยอดลงตัวเกือบทุกบรรทัด
  const valuesAt = (center: number) =>
    new Map(
      found
        .filter((entry) => Math.abs(entry.x - center) <= tolerance)
        .map((entry) => [entry.line, entry.value]),
    );
  const totals = valuesAt(amount.center);
  const unitPrice = columns.slice(0, -1).reverse().find((column) => {
    const pairs = [...valuesAt(column.center)].filter(([line]) => totals.has(line));
    if (pairs.length < COUNT_MIN_ROWS) return false;
    const typical = pairs.map(([, value]) => value).sort((a, b) => a - b)[pairs.length >> 1];
    const divides = pairs.filter(([line, value]) => totals.get(line)! % value === 0).length;
    return typical >= 2000 && divides / pairs.length >= COUNT_DIVIDES;
  });
  return { amount: amount.center, unitPrice: unitPrice?.center, tolerance };
}

/**
 * จัดกลุ่มตำแหน่ง x โดยยึดจุดเริ่มของแต่ละกลุ่ม ไม่ใช่ค่าเฉลี่ยที่ขยับไปเรื่อยๆ
 *
 * ถ้าเทียบกับค่าเฉลี่ยที่ขยับตาม ตัวเลขที่เรียงห่างกันทีละนิดจะลากกันเป็นสายยาว
 * จนกลายเป็นกลุ่มเดียวคร่อมครึ่งใบเสร็จ แล้วหาคอลัมน์ไม่เจอ (เคยพลาดมาแล้ว)
 * วิธีนี้กลุ่มหนึ่งกว้างไม่เกินค่า tolerance เสมอ
 */
function clusterPositions(spots: number[], tolerance: number): { center: number; count: number }[] {
  const sorted = [...spots].sort((a, b) => a - b);
  const clusters: { start: number; count: number; sum: number }[] = [];
  for (const spot of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && spot - last.start <= tolerance) {
      last.count += 1;
      last.sum += spot;
    } else {
      clusters.push({ start: spot, count: 1, sum: spot });
    }
  }
  return clusters.map(({ sum: total, count }) => ({ center: total / count, count }));
}

function amountIn(
  line: ReceiptLine,
  column: number,
  tolerance: number,
): { value: Money; decimals: boolean } | null {
  for (const word of line.words ?? []) {
    if (Math.abs(word.x1 - column) > tolerance) continue;
    const text = repairDigits(stripCurrency(word.text));
    if (!AMOUNT_WORD.test(text)) continue;
    if (isReferenceNumber(text)) continue;
    const value = parseBaht(text);
    if (value !== null && value !== 0) return { value, decimals: text.includes('.') };
  }
  return null;
}

/**
 * อ่านคำหนึ่งเป็นเลขนับ
 * เลข 1 บนกระดาษความร้อนโดนอ่านเป็น l I | บ่อยมาก แต่จะแปลงให้เฉพาะตอนที่
 * รู้แล้วว่าคำนั้นอยู่ในคอลัมน์ตัวเลข ไม่งั้นตัวอักษรในชื่อจะกลายเป็นจำนวน
 */
function countOf(text: string, inColumn: boolean): number | null {
  const match = DECORATED_COUNT.exec(text);
  if (match) return Number(match[1]) || null;
  return inColumn && /^[lI|!]$/.test(text) ? 1 : null;
}

/** อ่านเลขจำนวนเต็มที่อยู่ในคอลัมน์นั้น */
function countIn(line: ReceiptLine, column: number, tolerance: number): number | null {
  for (const word of line.words ?? []) {
    if (Math.abs(word.x1 - column) > tolerance) continue;
    const value = countOf(word.text, true);
    if (value !== null) return value;
  }
  return null;
}

/** บรรทัดสรุปที่แปลว่ารายการจบแล้ว */
const ENDS_ITEMS: (SummaryKind | null)[] = ['sub', 'net', 'subtotal'];

interface NumberColumns {
  quantity?: number;
  sequence?: number;
}

/** เลขนับเรียงตรงกันมาครึ่งใบ แต่อ่านหายเกินกว่าจะสรุปว่าเป็นคอลัมน์จำนวน */
const HALF_SEEN = 0.5;

/**
 * หาว่าคอลัมน์เลขสั้นๆ ในตารางคืออะไร: จำนวนที่สั่ง หรือลำดับที่
 *
 * layout ใบเสร็จต่างกันไปเรื่อย บางใบวางจำนวนไว้ซ้ายสุด ("3 Matcha 195.00")
 * บางใบไว้กลางคู่กับราคาต่อหน่วย และบางใบมีทั้งลำดับที่และจำนวน
 * จึงไม่เดาจากบรรทัดเดียว แต่ดูทั้งคอลัมน์ ตามน้ำหนักหลักฐานนี้
 * 1. คูณราคาต่อหน่วยแล้วได้ยอดพอดี = จำนวน แน่นอนที่สุด
 * 2. หัวตารางเขียนกำกับไว้ ("ลำดับ" "No." หรือ "จำนวน" "Qty")
 * 3. ไล่เพิ่มทีละหนึ่งตามบรรทัด = ลำดับที่
 * 4. หารยอดลงตัวเกือบทุกบรรทัด = จำนวน
 */
function detectNumberColumns(
  rows: Row[],
  columns: Columns,
  header: ReceiptLine | undefined,
): NumberColumns & { doubtful: boolean } {
  // นับทุกแถวก่อนถึงบรรทัดสรุปแรก แถวท้ายบิลไม่มีเลขนับ จะดึงสัดส่วนให้ตก
  const ends = rows.findIndex(
    (row, index) => index >= 2 && ENDS_ITEMS.includes(classify(nameFrom(row.line, columns))),
  );
  const itemRows = rows.slice(0, ends < 0 ? rows.length : ends).filter(isItemRow);
  const taken = [columns.amount, columns.unitPrice].filter((x): x is number => x !== undefined);
  const spots: number[] = [];
  for (const row of itemRows) {
    for (const word of row.line.words ?? []) {
      if (countOf(word.text, false) === null) continue;
      if (taken.some((column) => Math.abs(word.x1 - column) <= columns.tolerance)) continue;
      spots.push(word.x1);
    }
  }

  let doubtful = false;
  const result: NumberColumns = {};
  const candidates = clusterPositions(spots, columns.tolerance).sort((a, b) => b.count - a.count);
  for (const { center } of candidates) {
    const values = itemRows.map((row) => countIn(row.line, center, columns.tolerance));
    const role = roleOf(values, itemRows, headerRole(header, center, columns.tolerance));
    if (role && result[role] === undefined) result[role] = center;
    const present = values.filter((value) => value !== null).length;
    if (!role && present >= COUNT_MIN_ROWS && present / values.length >= HALF_SEEN) doubtful = true;
  }
  return { ...result, doubtful: doubtful && result.quantity === undefined };
}

const SEQUENCE_HEAD = /ลำดับ|^ที่$|^no\.?$|^#$|^item\s*no/i;
const QUANTITY_HEAD = /จำนวน|จำนวณ|จํานวน|^qty|^quantity|^q'?ty|^pcs/i;

/** หัวตารางช่องที่อยู่ตรงคอลัมน์นี้เขียนว่าอะไร */
function headerRole(
  header: ReceiptLine | undefined,
  center: number,
  tolerance: number,
): NumberRole | null {
  // ภาษาไทยโดนซอยเป็นตัวๆ ต้องต่อกลับเป็นช่องก่อนถึงจะอ่านคำได้
  const cells: ReceiptWord[] = [];
  for (const word of header?.words ?? []) {
    const last = cells[cells.length - 1];
    if (last && word.x0 - last.x1 <= spaceThreshold(last, word)) {
      last.text += word.text;
      last.x1 = word.x1;
    } else cells.push({ ...word });
  }
  for (const cell of cells) {
    // หัวตารางกว้างกว่าตัวเลขเสมอ เลขอาจอยู่ชิดซ้าย กลาง หรือขวาของหัวก็ได้
    if (center < cell.x0 - tolerance || center > cell.x1 + tolerance) continue;
    if (SEQUENCE_HEAD.test(cell.text)) return 'sequence';
    if (QUANTITY_HEAD.test(cell.text)) return 'quantity';
  }
  return null;
}

function roleOf(
  values: (number | null)[],
  rows: Pick<Row, 'amount' | 'unitPrice'>[],
  header: NumberRole | null,
): NumberRole | null {
  const present = values.filter((value) => value !== null).length;
  if (present < COUNT_MIN_ROWS && !(header && present >= 2)) return null;
  if (present / values.length < (header ? 0.5 : COUNT_COVERAGE)) return null;

  const priced = values.flatMap((value, index) => {
    const { amount, unitPrice } = rows[index];
    return value !== null && unitPrice ? [value * unitPrice === amount] : [];
  });
  // ทุกบรรทัดสั่งหนึ่งชิ้นพิสูจน์อะไรไม่ได้ ต้องมีเลขอื่นปนด้วย
  const varied = values.some((value) => value !== null && value !== 1);
  if (varied && priced.length >= 2 && priced.filter(Boolean).length / priced.length >= COUNT_DIVIDES) {
    return 'quantity';
  }
  if (header) return header;
  if (looksLikeSequence(values)) return 'sequence';
  return looksLikeCounts(values, rows.map((row) => row.amount)) ? 'quantity' : null;
}

/**
 * เลขไล่ตามบรรทัดหรือเปล่า
 *
 * ของเดิมต้องไล่ 1,2,3 ครบทุกตัวเป๊ะ พอ OCR อ่านตกไปบรรทัดเดียวก็กลายเป็น
 * "จำนวนที่สั่ง" ทันที แล้วราคาถูกหารด้วยลำดับที่ทั้งใบ
 * จึงดูแทนว่าเลขลบด้วยเลขบรรทัดได้ค่าเดิมซ้ำๆ เกินครึ่ง และไล่เพิ่มขึ้นตลอด
 */
export function looksLikeSequence(values: (number | null)[]): boolean {
  const seen = values.flatMap((value, index) => (value === null ? [] : [{ value, index }]));
  if (seen.length < COUNT_MIN_ROWS) return false;

  const offsets = new Map<number, number>();
  for (const { value, index } of seen) {
    offsets.set(value - index, (offsets.get(value - index) ?? 0) + 1);
  }
  const steady = Math.max(...offsets.values()) / seen.length;
  if (steady >= 0.75) return true;

  // บรรทัดหายไปกลางทาง เลขที่เหลือเลื่อนแต่ยังเพิ่มขึ้นทุกบรรทัด
  const rising = seen.every((entry, at) => at === 0 || entry.value > seen[at - 1].value);
  return rising && seen.length >= 4;
}

/** เลขชุดนี้เป็น "จำนวนที่สั่ง" จริงไหม หรือเป็นลำดับที่/เลขอื่นที่บังเอิญอยู่ตรงนั้น */
function looksLikeCounts(values: (number | null)[], amounts: Money[]): boolean {
  const present = values.filter((value): value is number => value !== null && value > 0);
  if (present.length < COUNT_MIN_ROWS) return false;
  if (present.length / values.length < COUNT_COVERAGE) return false;
  if (looksLikeSequence(values)) return false;

  const divides = values.filter(
    (value, index) => value !== null && value > 0 && amounts[index] % value === 0,
  ).length;
  return divides / present.length >= COUNT_DIVIDES;
}

/** ช่องจำนวนว่าง หรือเลขที่อ่านได้ใช้แบ่งราคาไม่ลงตัว */
const isUnsure = (seen: number | null | undefined, used: number) =>
  seen === null || seen === undefined || seen !== used;

/** แก้จำนวนของรายการที่อ่านไม่ชัด ยอดของบรรทัดคงเดิม */
export function withQuantity(parsed: ParsedReceipt, at: number, quantity: number): ParsedReceipt {
  return {
    ...parsed,
    items: parsed.items.map((item, index) => {
      if (index !== at) return item;
      const split = splitLineTotal(item.lineTotal, Math.max(1, quantity));
      return { ...item, quantity: split.quantity, unitPrice: split.unitPrice, quantityUnsure: undefined };
    }),
  };
}

/**
 * เปลี่ยนความหมายของเลขหน้ารายการตามที่ผู้ใช้บอก
 * ยอดของแต่ละบรรทัดไม่เปลี่ยน เปลี่ยนแค่ว่าจะแบ่งเป็นกี่ชิ้น
 */
export function withNumberRole(parsed: ParsedReceipt, role: NumberRole): ParsedReceipt {
  const column = parsed.numberColumn;
  if (!column || column.role === role) return parsed;
  return {
    ...parsed,
    numberColumn: { ...column, role },
    items: parsed.items.map((item, index) => {
      const count = role === 'quantity' ? (column.values[index] ?? 1) : 1;
      const split = splitLineTotal(item.lineTotal, count);
      return {
        ...item,
        quantity: split.quantity,
        unitPrice: split.unitPrice,
        quantityUnsure:
          (role === 'quantity' && isUnsure(column.values[index], split.quantity)) || undefined,
      };
    }),
  };
}

interface Row {
  line: ReceiptLine;
  amount: Money;
  unitPrice: Money | null;
  /** ตัวเลขที่อ่านมามีจุดทศนิยมหรือเปล่า ใช้คัดเลขที่ไม่ใช่เงินออก */
  decimals: boolean;
}

/** ยอดในคอลัมน์มีทศนิยมมากกว่าสัดส่วนนี้ ถือว่าใบนี้พิมพ์ทศนิยมเสมอ */
const DECIMAL_CONSISTENCY = 0.7;

/**
 * คัดแถวที่ตัวเลขไม่มีทศนิยมออก เมื่อทั้งใบพิมพ์ทศนิยมเสมอ
 *
 * ของจริงที่เจอ: "Beverly Hills, CA 90210" กลายเป็นรายการราคา 90,210
 * และ "TUE JANUARY 30,2018" กลายเป็น 302,018 เพราะมันไปตรงคอลัมน์ราคาพอดี
 * รหัสไปรษณีย์กับวันที่ไม่มีทศนิยม ส่วนราคาบนใบเดียวกันมีครบทุกบรรทัด
 */
function dropOddAmounts(rows: Row[]): Row[] {
  if (rows.length === 0) return rows;
  const withDecimals = rows.filter((row) => row.decimals).length;
  if (withDecimals / rows.length < DECIMAL_CONSISTENCY) return rows;
  return rows.filter((row) => row.decimals);
}

function parseByColumn(lines: ReceiptLine[], columns: Columns): ParsedReceipt {
  /**
   * ใบบอกเองว่าภาษีรวมอยู่ในยอดแล้ว ("(VAT INCLUDED)", "TOTAL INCLUDES GST OF")
   * ต้องดูทั้งใบ ไม่ใช่เฉพาะบรรทัดที่มีตัวเลข เพราะมันมักอยู่บนหัวบิล
   * ถ้าไม่ดู จะเอาภาษีไปบวกทับยอดที่รวมภาษีอยู่แล้ว
   */
  const taxInside = lines.some((line) => saysTaxIncluded(collapse(line.text)));

  // ตัดหัวบิลทิ้งถ้าหาหัวตารางเจอ ไม่เจอก็ใช้ทั้งใบเหมือนเดิม
  // หัวตารางต้องมาก่อนราคา "Total Items 2" ท้ายบิลหน้าตาคล้ายกันแต่อยู่ใต้รายการ
  const moneyRows = lines.map((line) =>
    Number(amountIn(line, columns.amount, columns.tolerance)?.decimals ?? false),
  );
  const headerAt = lines.findIndex(
    (line, index) =>
      isTableHeader(collapse(line.text)) &&
      moneyRows.slice(0, index).reduce((total, value) => total + value, 0) < 2,
  );
  const body = headerAt >= 0 ? lines.slice(headerAt + 1) : lines;

  const found: Row[] = [];
  for (const line of body) {
    const cell = amountIn(line, columns.amount, columns.tolerance);
    if (cell === null) continue;
    const amount = cell.value;
    // "- ระดับความหวาน: หวานน้อย 50%" เป็นตัวเลือกของรายการข้างบน ไม่ใช่รายการใหม่
    // ต้องตัดก่อนนับผลรวมสะสม ไม่งั้นยอดที่ OCR อ่านเพี้ยนจะทำให้หาจุดตัดไม่เจอ
    const label = nameFrom(line, columns);
    if (MODIFIER_LINE.test(label) && classify(label) === null) continue;
    found.push({
      line,
      amount,
      decimals: cell.decimals,
      unitPrice:
        columns.unitPrice === undefined ? null : (amountIn(line, columns.unitPrice, columns.tolerance)?.value ?? null),
    });
  }

  const result: ParsedReceipt = { items: [], reconciled: false, confidence: 0 };
  const rows = dropOddAmounts(found);
  if (rows.length === 0) return result;

  // ต้องรู้ก่อนว่าคอลัมน์จำนวนอยู่ตรงไหน ชื่อรายการจะได้ไม่เอาเลขจำนวนไปด้วย
  const { doubtful, ...numbers } = detectNumberColumns(rows, columns, headerAt >= 0 ? lines[headerAt] : undefined);
  const withCount: Columns = { ...columns, ...numbers };

  const split = findSubtotalSplit(rows, (row) => nameFrom(row.line, withCount));
  const hasSplit = split !== null;

  /**
   * หาจุดตัดด้วยผลรวมไม่เจอ ก็ใช้บรรทัดยอดรวมบรรทัดแรกเป็นเส้นแบ่งแทน
   *
   * ของเดิมคัดทีละบรรทัดทั้งใบ บรรทัดท้ายบิลที่ OCR อ่านชื่อเพี้ยนจนไม่รู้จัก
   * จึงกลายเป็นรายการสินค้า (ใบ Tops: "ประหยัดวันนี้" อ่านได้เป็น "ประชปัตวันน"
   * เลยกลายเป็นสินค้าราคา 60.25) พอมีเส้นแบ่งแล้วของท้ายบิลจะไม่ปนขึ้นมา
   *
   * ต้องมีรายการนำหน้าอย่างน้อยสองบรรทัดก่อน กันสินค้าที่ชื่อขึ้นต้นด้วย "รวม"
   * ไปตัดบิลตั้งแต่บรรทัดแรกๆ
   */
  const stopAt = rows.findIndex(
    (row, index) => index >= 2 && ENDS_ITEMS.includes(classify(nameFrom(row.line, withCount))),
  );
  const boundary = hasSplit ? split : stopAt >= 0 ? stopAt : rows.length;

  /**
   * ในเขตรายการก็ยังต้องคัดบรรทัดที่รู้ว่าเป็นอะไรออก เช่นบรรทัดจ่ายเงิน
   * ที่บางใบพิมพ์ไว้ก่อนบรรทัดยอดรวม
   * ยอดติดลบยังเก็บไว้ เพราะเป็นคูปองของสินค้าบรรทัดบน ไม่ใช่บรรทัดสรุป
   */
  const inItems = (row: Row) => classify(collapse(row.line.text)) === null;
  /**
   * ใบที่ไม่มียอดรวมย่อย ค่าบริการกับ VAT จะอยู่ก่อนบรรทัดยอดรวมพอดี
   * ถ้าไม่แยกออก "ค่าบริการ 10%" จะกลายเป็นอาหารหนึ่งจาน แล้วถูกหารเท่ากันทุกคน
   * แทนที่จะเฉลี่ยตามที่แต่ละคนกิน ดูเฉพาะบรรทัดท้ายที่ติดกัน กันสินค้าชื่อคล้าย
   */
  const FEES: (SummaryKind | null)[] = ['service', 'vat', 'discount'];
  let feesFrom = boundary;
  while (
    hasSplit &&
    feesFrom > 1 &&
    FEES.includes(classify(nameFrom(rows[feesFrom - 1].line, withCount)))
  ) {
    feesFrom -= 1;
  }
  const feeRows = rows.slice(feesFrom, boundary);

  const itemRows = hasSplit ? rows.slice(0, feesFrom) : rows.slice(0, boundary).filter(inItems);
  // ยังต้องอ่านบรรทัดสรุปต่อ ไม่งั้นยอดบนใบเสร็จหายไปเฉยๆ
  const restRows = hasSplit
    ? rows.slice(boundary)
    : rows.filter((row, index) => index >= boundary || !inItems(row));

  /**
   * ยอดติดลบที่แทรกอยู่ระหว่างรายการ คือคูปองของสินค้าบรรทัดบน
   * (ใบ Tops: "CPN3 - BHT -10.50" ใต้ JTB สันนอกสไลซ์)
   * มันถูกหักออกจากยอดรวมบนใบไปแล้ว ต้องหักจากผลบวกรายการด้วย
   * ไม่งั้นรายการจะบวกได้มากกว่ายอดบนใบเสมอ แล้วไม่มีวันตรงกัน
   */
  const itemDiscount = itemRows
    .filter((row) => row.amount < 0)
    .reduce((total, row) => total + Math.abs(row.amount), 0);

  const shown = withCount.quantity ?? withCount.sequence;
  const shownValues: (number | null)[] = [];
  for (const row of itemRows) {
    const label = nameFrom(row.line, withCount);
    if (!label || row.amount <= 0) continue;
    const counted =
      withCount.quantity === undefined
        ? null
        : countIn(row.line, withCount.quantity, columns.tolerance);
    const item = toItem(label, row.amount, row.unitPrice, counted);
    // มีราคาต่อหน่วยหารลงตัวแล้ว จำนวนพิสูจน์ได้ ไม่ต้องสงสัย
    const proven = row.unitPrice !== null && row.unitPrice * item.quantity === row.amount;
    const missed = withCount.quantity !== undefined && isUnsure(counted, item.quantity);
    if (!proven && (missed || doubtful)) item.quantityUnsure = true;
    result.items.push(item);
    shownValues.push(shown === undefined ? null : countIn(row.line, shown, columns.tolerance));
  }
  if (shown !== undefined) {
    result.numberColumn = {
      role: withCount.quantity === undefined ? 'sequence' : 'quantity',
      values: shownValues,
    };
  }

  let subtotal: Money | undefined;
  let netTotal: Money | undefined;
  for (const row of feeRows) {
    const kind = classify(nameFrom(row.line, withCount));
    const value = Math.abs(row.amount);
    if (kind === 'discount') result.discount = (result.discount ?? 0) + value;
    else if (kind === 'service') result.serviceCharge = (result.serviceCharge ?? 0) + value;
    else result.vat = (result.vat ?? 0) + value;
  }
  for (const [index, row] of restRows.entries()) {
    const kind = classify(nameFrom(row.line, withCount));
    const value = Math.abs(row.amount);
    // แถวแรกหลังจุดตัดคือยอดรวมรายการ ต่อให้ OCR อ่านคำว่า "รวม" เพี้ยนไปก็ตาม
    // เชื่อได้เฉพาะตอนมีจุดตัดจริง ไม่มีจุดตัดก็ต้องให้คำขึ้นต้นบอกเท่านั้น
    if (hasSplit && index === 0 && (kind === null || kind === 'sub' || kind === 'subtotal')) {
      // มีค่าธรรมเนียมอยู่ก่อนหน้าแล้ว บรรทัดนี้จึงเป็นยอดสุทธิ ไม่ใช่ยอดรวมย่อย
      if (feeRows.length > 0) {
        netTotal = value;
        continue;
      }
      subtotal = value;
      continue;
    }
    if (kind === 'net') netTotal = value;
    else if (kind === 'subtotal') subtotal ??= value;
    else if (kind === 'sub') {
      /**
       * มีทั้ง "Sub Total" และ "Total" บนใบเดียวกัน ตัวหลังคือยอดสุทธิ ไม่ใช่ยอดรวมย่อยซ้ำ
       * ของเดิมเขียนลงตัวแปรเดียวกัน ตัวหลังเลยหายไป แล้วรายงานยอดก่อนภาษีเป็นยอดบิล
       * พร้อมบอกว่า "ตรงกัน" เพราะรายการบวกกันได้เท่ายอดรวมย่อยพอดี
       *
       * รับเฉพาะยอดที่อยู่ในช่วงครึ่งเท่าถึงสองเท่าของยอดรวมย่อย
       * มากกว่าได้เพราะมีภาษีกับค่าบริการ น้อยกว่าได้เพราะมีส่วนลด
       * แต่ไม่เคยต่างกันเป็นเท่าตัว ถ้าต่างมากแปลว่า OCR อ่านเพี้ยน
       * (เจอมาแล้ว: "฿450.00" อ่านเป็น "8450.00")
       */
      if (subtotal === undefined) subtotal = value;
      else if (netTotal === undefined && value >= subtotal / 2 && value <= subtotal * 2) {
        netTotal = value;
      }
    }
    else if (kind === 'discount') result.discount ??= value;
    else if (kind === 'service') result.serviceCharge ??= value;
    else if (kind === 'vat') result.vat ??= value;
  }

  const itemsNet = sum(result.items.map((item) => item.lineTotal)) - itemDiscount;

  /**
   * ใบกำกับภาษีไทยแบบราคารวมภาษี: "รวม 321 / ก่อนภาษี 300 / VAT 7% 21"
   * ไม่มีคำบอกตรงๆ ว่ารวมแล้ว แต่ภาษีเท่ากับ 7/107 ของยอดพอดี
   */
  const gross = netTotal ?? subtotal;
  const vatInside =
    taxInside ||
    (result.vat !== undefined &&
      gross === itemsNet &&
      (subtotal === undefined || subtotal === gross) &&
      Math.abs(result.vat * 107 - gross * 7) <= 107);
  if (vatInside && result.vat !== undefined) result.vatIncluded = true;

  const expected =
    (subtotal ?? itemsNet) -
    (result.discount ?? 0) +
    (result.serviceCharge ?? 0) +
    (vatInside ? 0 : (result.vat ?? 0));

  /**
   * ไม่มีบรรทัดที่บอกยอดสุทธิชัดๆ (OCR อ่านคำเพี้ยน) ให้ใช้ยอดที่ประกอบขึ้นเอง
   * ถ้ามันตรงกับตัวเลขที่ใหญ่สุดในคอลัมน์ ก็มั่นใจได้พอสมควรว่าถูก
   */
  const biggest = Math.max(...rows.map((row) => Math.abs(row.amount)));
  result.total = netTotal ?? (expected === biggest ? expected : (subtotal ?? undefined));

  /**
   * บนใบมีบรรทัดที่อ่านชื่อออกแต่บอกไม่ได้ว่าคืออะไร และยอดใหญ่กว่าทุกยอดที่คิดได้
   * แปลว่าอ่านตกบรรทัดสำคัญไปแล้ว จะบอกว่า "ตรงกัน" ไม่ได้
   *
   * วัดจากใบจริง: ใบที่มี "Balance Due 179.94" กับ "GRAT 18" ให้ยอด 167.00
   * แล้วบอกว่าตรงกัน เพราะรายการบวกกันได้เท่ายอดรวมย่อยพอดี — ผิดแบบเงียบที่สุด
   *
   * นับเฉพาะบรรทัดที่มีชื่อกำกับ บรรทัดที่เหลือแต่ตัวเลขลอยๆ ไม่นับ
   * เพราะมันคือเศษที่ OCR อ่านมามั่ว ไม่ใช่บรรทัดที่เราอ่านตก
   * และเทียบกับทั้งยอดรวมย่อยและยอดสุทธิ เพราะบิลที่มีส่วนลด
   * ยอดรวมย่อมมากกว่ายอดสุทธิเป็นปกติ
   */
  const accounted = Math.max(result.total ?? 0, subtotal ?? 0);
  const missed = restRows.some((row) => {
    const label = nameFrom(row.line, withCount).replace(/[^\p{L}]/gu, '');
    return label.length >= 1 && classify(nameFrom(row.line, withCount)) === null &&
      Math.abs(row.amount) > accounted;
  });

  /**
   * จุดตัดที่ไม่มีคำบอกว่าเป็นยอดรวม อาจเป็นแค่สินค้าที่ราคาบังเอิญเท่ากับผลบวกข้างบน
   * ("10 + 70 + 80" แล้วจานถัดมาราคา 160) ใบที่บรรทัดยอดรวมหลุดไปจะผิดครึ่งหนึ่ง
   * แล้วบอกว่าตรงกัน จึงต้องมีบรรทัดอื่นที่อ่านชื่อออกมายืนยันยอดเดียวกันก่อน
   */
  const boundaryName = hasSplit ? nameFrom(rows[boundary].line, withCount) : '';
  const letters = boundaryName.replace(/[^\p{L}]/gu, '').length;
  const confirmed =
    netTotal !== undefined ||
    result.vat !== undefined ||
    result.serviceCharge !== undefined ||
    // ยอดเดิมพิมพ์ซ้ำอีกบรรทัด (ใบกำกับภาษีจริง: อ่านชื่อเพี้ยนทั้งสองบรรทัด)
    (itemRows.length >= 3 &&
      restRows.slice(1).some((row) => row.amount === restRows[0].amount)) ||
    // เหลือเศษตัวอักษรนิดเดียวใต้รายการหลายบรรทัด คือคำว่ารวมที่อ่านขาด (ใบ Thong-Urai)
    (letters <= 3 && itemRows.length >= 4);
  const guessedSplit = hasSplit && !soundsLikeTotal(boundaryName) && !confirmed;

  /** บรรทัดที่เขียนว่ายอดรวมชัดๆ แต่ยอดไม่ตรงกับยอดไหนที่คิดได้เลย */
  const contradicted = restRows.some(
    (row) =>
      ENDS_ITEMS.includes(classify(nameFrom(row.line, withCount))) &&
      Math.abs(row.amount) > accounted,
  );
  const doubtfulFee = [...feeRows, ...restRows].some((row) =>
    isDoubtfulFee(nameFrom(row.line, withCount), Math.abs(row.amount), itemsNet, result),
  );

  // คูปองท้ายสินค้าต้องส่งต่อเป็นส่วนลดด้วย ไม่งั้นใส่ลงบิลแล้วยอดเกินเสมอ
  if (itemDiscount > 0) result.discount = (result.discount ?? 0) + itemDiscount;

  result.reconciled =
    result.items.length > 0 &&
    !guessedSplit &&
    !contradicted &&
    !doubtfulFee &&
    itemsNet === (subtotal ?? itemsNet) &&
    result.total !== undefined &&
    expected === result.total &&
    !missed;

  return result;
}

/**
 * หาว่ารายการจบตรงไหน โดยดูว่ายอดบรรทัดไหนเท่ากับผลรวมของทุกบรรทัดก่อนหน้าพอดี
 *
 * นี่คือกฎที่แข็งแรงที่สุดที่มี เพราะใบเสร็จทุกใบต้องบวกแล้วตรง
 * ไม่ต้องพึ่งว่า OCR จะอ่านคำว่า "รวมเงิน" ออกหรือเปล่า
 * เอาจุดตัดที่อยู่ท้ายสุด เผื่อรายการสองตัวแรกบังเอิญราคาเท่ากัน
 */
function findSubtotalSplit(rows: Row[], nameOf: (row: Row) => string): number | null {
  let running = 0;
  let found: number | null = null;
  for (const [index, row] of rows.entries()) {
    if (index >= 1 && running > 0 && running === row.amount) {
      const kind = classify(nameOf(row));
      /**
       * เจอบรรทัดยอดรวมจริงแล้วหยุดเลย ห้ามเอาบรรทัดที่อยู่ถัดไป
       * จ่ายแบงก์พันกับบิล 500: เงินสด 1,000 เท่ากับ รายการ 500 + ยอดรวม 500 พอดี
       * ของเดิมจึงไปตัดที่บรรทัดเงินสด ได้ยอดบิล 1,000 แล้วบอกว่าตรงกัน
       */
      if (ENDS_ITEMS.includes(kind)) return index;
      if (kind === null && looksLikeSummary(nameOf(row), index)) found = index;
    }
    running += row.amount;
  }
  return found;
}

/** ไม่มีชื่อเลย หรือยังเหลือคำว่ารวมให้เห็น แม้ตัวอื่นจะอ่านเพี้ยน */
function soundsLikeTotal(name: string): boolean {
  if (classify(name) !== null) return true;
  return !/\p{L}{2}/u.test(name) || /รวม|สุทธิ|ทั้งสิ้น|total/i.test(name);
}

/** ค่าบริการกับภาษีไม่เคยเกินส่วนนี้ของค่าอาหาร เกินแปลว่าน่าจะเป็นสินค้า */
const FEE_CEILING = 0.3;
/** คำที่อยู่บนบรรทัดค่าธรรมเนียมจริงๆ ตัดออกแล้วยังเหลือชื่ออีกยาว = น่าสงสัย */
const FEE_VOCABULARY =
  /ภาษี|มูลค่า|เพิ่ม|ค่าบริการ|เซอร์วิส|ค่าทิป|service|charge|sales?|state|city|local|tax|vat|gst|svc|gratuity|grat|suggested|included?|amount|total|รวม|แล้ว|ยอด|บาท|thb/gi;

/**
 * บรรทัดที่ขึ้นต้นเหมือนค่าธรรมเนียม แต่อาจเป็นชื่อสินค้า เช่น "Service Dog Biscuit"
 *
 * ตัดสินจากชื่ออย่างเดียวไม่ได้ เพราะ "Service Chorge" ที่อ่านเพี้ยนก็หน้าตาแบบเดียวกัน
 * จึงให้ยอดช่วยยืนยัน: ค่าธรรมเนียมจริงเป็นเปอร์เซ็นต์ลงตัวของค่าอาหาร
 * ยืนยันไม่ได้ก็แค่ไม่บอกว่า "ตรงกัน" ให้คนดูเอง
 */
function isDoubtfulFee(
  name: string,
  value: Money,
  items: Money,
  fees: Pick<ParsedReceipt, 'discount' | 'serviceCharge'>,
): boolean {
  const kind = classify(name);
  if (kind !== 'service' && kind !== 'vat') return false;
  if (value > items * FEE_CEILING) return true;
  if (/[\d%]/.test(name)) return false;
  if (name.replace(FEE_VOCABULARY, '').replace(/[^\p{L}]/gu, '').length < 4) return false;
  const net = items - (fees.discount ?? 0);
  const bases = [items, net, items + (fees.serviceCharge ?? 0), net + (fees.serviceCharge ?? 0)];
  return !bases.some((base) => {
    const percent = Math.round((value * 100) / base);
    return percent >= 1 && Math.abs(value * 100 - base * percent) <= 200;
  });
}

/** จำนวนตัวอักษรที่มากพอจะบอกว่านี่คือชื่อสินค้า ไม่ใช่คำว่า "รวม" */
const NAME_IS_PRODUCT = 15;

/**
 * บรรทัดที่ยอดบังเอิญเท่ากับผลรวมข้างบน อาจเป็นแค่สินค้าราคาซ้ำกันสองชิ้นติดกัน
 * (เจอมาแล้ว: เพียวรีน่าวันสองสูตร ราคา 806.40 เท่ากันเป๊ะ เรียงติดกัน)
 * บรรทัดยอดรวมจะไม่มีชื่อสินค้ายาวๆ อยู่ในคอลัมน์รายการ ใช้ข้อนี้กันไว้
 */
/**
 * @param leading จำนวนบรรทัดที่อยู่ก่อนหน้าและถูกบวกรวมมาแล้ว
 *
 * ชื่อยาวๆ ยอมให้ผ่านได้ถ้ามีบรรทัดนำหน้าตั้งแต่สองบรรทัดขึ้นไป
 * เพราะการที่ยอดบรรทัดหนึ่งบังเอิญเท่ากับผลบวกของสามบรรทัดขึ้นไปนั้นยากมาก
 * ที่เคยพลาดคือสินค้าสองตัวราคาเท่ากันเรียงติดกัน ซึ่งมีบรรทัดนำหน้าแค่บรรทัดเดียว
 * กฎนี้ทำให้ "Eat-In Total (incl GST)" ซึ่งชื่อยาวแต่เป็นยอดรวมจริง ผ่านได้
 */
function looksLikeSummary(name: string, leading: number): boolean {
  if (classify(name)) return true;
  if (name.replace(/[^\p{L}]/gu, '').length < NAME_IS_PRODUCT) return true;
  return leading >= 2;
}

/** ไม่มีจุดตัดให้เห็น ใช้คำขึ้นต้นตัดสินแทน */
function isItemRow(row: Row): boolean {
  return classify(collapse(row.line.text)) === null && row.amount > 0;
}

/**
 * คำนี้คือ "ตัวเลขในคอลัมน์จำนวน" หรือเปล่า
 *
 * ต้องเช็คว่าเป็นตัวเลขด้วย ไม่ใช่ตัดทุกคำที่บังเอิญอยู่ตรงตำแหน่งนั้น
 * ใบที่วางคอลัมน์จำนวนไว้ซ้ายสุด คำว่า "ค่าบริการ" กับ "ส่วนลด" ก็เริ่มตรงนั้นพอดี
 * ของเดิมตัดทิ้งไปด้วย ค่าธรรมเนียมเลยหายทั้งบรรทัด แล้วยอดผิดโดยไม่มีอะไรเตือน
 */
function isCountCell(word: ReceiptWord, columns: Columns): boolean {
  return [columns.quantity, columns.sequence].some(
    (column) =>
      column !== undefined &&
      Math.abs(word.x1 - column) <= columns.tolerance &&
      countOf(word.text, true) !== null,
  );
}

/**
 * ข้อความในคอลัมน์รายการ = คำที่อยู่ซ้ายของคอลัมน์ตัวเลข
 *
 * คืนของดิบ ยังไม่ตัดรหัสสินค้าหรือจำนวนชิ้นออก เพราะคนเรียกต้องใช้ของดิบ:
 * toItem ต้องอ่านจำนวนชิ้นที่นำหน้าชื่อ ถ้าตัดทิ้งที่นี่จำนวนจะหายทั้งบิล
 */
function nameFrom(line: ReceiptLine, columns: Columns): string {
  // คอลัมน์เก็บเป็นขอบขวา ตัวเลขกว้างได้ถึงราวครึ่งหนึ่งของ tolerance จึงเผื่อไว้
  const limit = (columns.unitPrice ?? columns.amount) - columns.tolerance * 4;
  const words = (line.words ?? []).filter((word) => word.x1 < limit && !isCountCell(word, columns));
  return words.length > 0 ? joinWords(words) : collapse(line.text);
}

/**
 * ต่อคำกลับเป็นข้อความ โดยเติมช่องว่างเฉพาะตอนที่บนรูปมันห่างกันจริง
 *
 * ภาษาไทยไม่มีช่องว่างระหว่างคำ tesseract จึงซอย "เพียวรีน่าวัน" ออกเป็น
 * "เพ" "ี" "ย" "ว" ... ทีละตัว ถ้าต่อด้วยช่องว่างทั้งหมดจะได้ "เพ ี ย ว" อ่านไม่ออก
 * วัดจากใบจริง: ตัวอักษรในคำเดียวกันห่างกัน -1 ถึง 1 px ส่วนช่องว่างจริงห่าง 5 px ขึ้นไป
 * ใช้เกณฑ์ตามขนาดตัวอักษรในบรรทัดนั้น จะได้ไม่พังเวลาฟอนต์ใหญ่หรือเล็กกว่านี้
 */
function joinWords(words: ReceiptWord[]): string {
  let text = '';
  let previous: ReceiptWord | null = null;
  for (const word of words) {
    if (previous && word.x0 - previous.x1 > spaceThreshold(previous, word)) text += ' ';
    text += word.text;
    previous = word;
  }
  return collapse(text);
}

const THAI_CHAR = /[\u0E00-\u0E7F]/;

/**
 * ช่องว่างต้องกว้างเท่าไหร่จึงนับว่าเป็นช่องว่างจริง
 *
 * วัดจากใบจริง: ระยะระหว่างตัวอักษรไทยในคำเดียวกันกว้างสุด 12px
 * ส่วนระยะระหว่างคำอังกฤษจริงแคบสุด 13px — ใกล้กันเกินกว่าจะตัดสินด้วยระยะล้วน
 * แต่ tesseract ซอยเป็นตัวๆ แค่กับภาษาไทย อังกฤษมันหั่นตามคำถูกอยู่แล้ว
 * จึงยุบติดกันเฉพาะตอนไทยชนไทย นอกนั้นเชื่อที่ tesseract แบ่งมา
 */
function spaceThreshold(previous: ReceiptWord, next: ReceiptWord): number {
  const before = [...previous.text];
  const after = [...next.text];
  const thaiPair =
    THAI_CHAR.test(before[before.length - 1] ?? '') && THAI_CHAR.test(after[0] ?? '');
  if (!thaiPair) return 2;
  // เทียบกับความกว้างต่อตัวอักษร เพราะขนาดฟอนต์ต่างกันไปตามรูป
  const charWidth = (previous.x1 - previous.x0) / Math.max(1, before.length);
  return Math.max(6, charWidth * 1.2);
}

export function cleanName(text: string): string {
  return stripLeadingQuantity(text).name;
}

/**
 * แยกจำนวนชิ้นที่พิมพ์ไว้หน้าชื่อออกมา เช่น "3 Matcha" หรือ "2 Dip pistachio donut"
 *
 * ใบเสร็จร้านอาหารหลายเจ้าวางคอลัมน์จำนวนไว้ซ้ายสุด ไม่ใช่ขวาแบบใบกำกับภาษี
 * ของเดิมโยนเลขนั้นทิ้งไปกับขยะนำหน้า จำนวนชิ้นจึงเป็น 1 หมดทั้งบิล
 */
export function stripLeadingQuantity(text: string): { name: string; quantity: number | null } {
  // "1.ข้าวผัด" ลำดับที่พิมพ์ติดกับชื่อ ตัดออกก่อน
  let tokens = collapse(text)
    .replace(/^\d{1,2}[.)](?=\p{L})/u, '')
    .split(' ')
    .filter(Boolean);

  // ตัดทุกอย่างถึงรหัสสินค้า ถ้ามันโผล่มาในสามคำแรก
  const codeAt = tokens.slice(0, 3).findIndex((token) => /^\d{5,}$/.test(token));
  if (codeAt >= 0) tokens = tokens.slice(codeAt + 1);

  let quantity: number | null = null;
  // เลขตัวแรกที่เป็นจำนวนเต็มสั้นๆ และมีชื่อตามมา อาจเป็นคอลัมน์จำนวน
  // ยังไม่เชื่อตรงนี้ คนเรียกต้องเอาไปตรวจกับทั้งใบก่อน
  if (tokens.length >= 2 && COUNT_WORD.test(tokens[0]) && /\p{L}/u.test(tokens.slice(1).join(''))) {
    quantity = Number(tokens[0]);
    tokens = tokens.slice(1);
  }

  // ตัดเศษขยะนำหน้าที่ไม่มีตัวอักษรเลย เช่น "(|" "|" "2"
  while (tokens.length > 0 && !/\p{L}{2}/u.test(tokens[0])) tokens.shift();

  return { name: collapse(tokens.join(' ')).replace(TRAILING_UNIT, '').trim(), quantity };
}

// ── อ่านแบบข้อความเรียง (ทางสำรองตอนไม่มีตำแหน่งคำ) ──────────────────────

function parseByText(lines: ReceiptLine[]): ParsedReceipt {
  const result: ParsedReceipt = { items: [], reconciled: false, confidence: 0 };
  const candidates: { label: string; amount: Money }[] = [];
  let netTotal: Money | undefined;
  let subTotal: Money | undefined;
  let sawSummary = false;
  const fees: { label: string; value: Money }[] = [];

  for (const line of lines) {
    const text = collapse(line.text);
    const priceMatch = PRICE_AT_END.exec(text);
    const label = collapse(priceMatch ? text.slice(0, priceMatch.index) : text);
    const amount = priceMatch ? parseBaht(priceMatch[1]) : null;

    const kind = classify(label);
    if (kind) {
      sawSummary = true;
      if (amount === null) continue;
      const value = Math.abs(amount);
      fees.push({ label, value });
      if (kind === 'net') netTotal ??= value;
      else if (kind === 'subtotal') subTotal ??= value;
      else if (kind === 'sub') {
        // มียอดรวมย่อยแล้ว ตัวถัดมาคือยอดสุทธิ
        if (subTotal === undefined) subTotal = value;
        else if (value >= subTotal / 2 && value <= subTotal * 2) netTotal ??= value;
      }
      else if (kind === 'discount') result.discount ??= value;
      else if (kind === 'service') result.serviceCharge ??= value;
      else if (kind === 'vat') result.vat ??= value;
      continue;
    }

    if (FOOTER_HINTS.test(text)) continue;
    if (!priceMatch || amount === null || amount <= 0 || !label) continue;
    if (HEADER_HINTS.test(text)) continue;
    if (sawSummary) continue;

    candidates.push({ label, amount });
  }

  /**
   * ไม่มีพิกัดคำให้ดูว่าเลขเรียงเป็นคอลัมน์ไหม ใช้เลขนำหน้าชื่อแทน
   * แต่ยังต้องผ่านเกณฑ์เดียวกัน ไม่งั้นใบที่ขึ้นต้นด้วยลำดับที่จะถูกหารราคาผิด
   */
  const leading = candidates.map((entry) => stripLeadingQuantity(entry.label).quantity);
  const trusted = looksLikeCounts(
    leading,
    candidates.map((entry) => entry.amount),
  );
  result.items = candidates.map((entry, index) =>
    toItem(entry.label, entry.amount, null, trusted ? leading[index] : null),
  );

  result.total = netTotal ?? subTotal;
  const itemsTotal = sum(result.items.map((item) => item.lineTotal));
  const taxInside = lines.some((line) => saysTaxIncluded(collapse(line.text)));
  if (taxInside && result.vat !== undefined) result.vatIncluded = true;
  // ต้องเริ่มจากผลบวกรายการเสมอ ถ้าเริ่มจากยอดรวมบนใบ จะเป็นการเทียบเลขกับตัวมันเอง
  const expected =
    itemsTotal -
    (result.discount ?? 0) +
    (result.serviceCharge ?? 0) +
    (taxInside ? 0 : (result.vat ?? 0));
  result.reconciled =
    result.items.length > 0 &&
    result.total !== undefined &&
    expected === result.total &&
    !fees.some((fee) => isDoubtfulFee(fee.label, fee.value, itemsTotal, result));
  return result;
}

// ── ตัวช่วย ───────────────────────────────────────────────────────────────

/**
 * @param counted จำนวนที่ตรวจแล้วว่ามาจากคอลัมน์จำนวนจริง ไม่ใช่เลขที่เดาจากบรรทัดเดียว
 */
function toItem(
  label: string,
  lineTotal: Money,
  unitPrice: Money | null,
  counted: number | null = null,
): ReceiptItem {
  // ชื่อต้องตัดเลขนำหน้าทิ้งเสมอ แต่จะเชื่อว่าเลขนั้นคือจำนวนก็ต่อเมื่อตรวจทั้งใบแล้ว
  const lead = stripLeadingQuantity(label);
  const fromText = splitQuantity(lead.name);
  const { name, quantity } =
    counted !== null ? { name: lead.name, quantity: counted } : fromText;

  /**
   * มีคอลัมน์ราคาต่อหน่วยให้ดู ใช้ตัวนั้นหาจำนวนชิ้นแทนการอ่านจากชื่อ
   * แม่นกว่ามาก เพราะ OCR อ่าน "x8" เพี้ยนได้ แต่ 806.40 ÷ 100.80 = 8 เป๊ะ
   * หารไม่ลงตัวเมื่อไหร่แปลว่าอ่านผิดสักตัว ก็ไม่ใช้
   */
  if (unitPrice && unitPrice > 0 && lineTotal % unitPrice === 0) {
    const derived = lineTotal / unitPrice;
    if (derived >= 1 && derived <= 999) {
      return { name: name || label, quantity: derived, unitPrice, lineTotal };
    }
  }

  // กฎเดียวกับตอนพิมพ์เอง เลขเดียวกันต้องเข้าบิลแบบเดียวกันไม่ว่ามาทางไหน
  const split = splitLineTotal(lineTotal, quantity);
  return { name: name || label, quantity: split.quantity, unitPrice: split.unitPrice, lineTotal };
}

function splitQuantity(label: string): { name: string; quantity: number } {
  const withNumber = /^(.*?)[\s]*[x×*%]\s*(\d{1,3})$/i.exec(label);
  if (withNumber) {
    return { name: collapse(withNumber[1]), quantity: Number(withNumber[2]) };
  }
  const garbled = /^(.*?)\s+[x×*]\s*[^\s]{0,2}$/i.exec(label);
  if (garbled && collapse(garbled[1])) {
    return { name: collapse(garbled[1]), quantity: 1 };
  }
  return { name: label, quantity: 1 };
}

/**
 * เทียบแบบ "ขึ้นต้นด้วย" เท่านั้น
 * ถ้าเทียบแบบ "มีคำนี้อยู่ในบรรทัด" รายการชื่อ "ซีฟู้ดรวม" จะโดนนับเป็นยอดรวมทันที
 */
function classify(label: string): SummaryKind | null {
  // OCR อ่าน "Subtotal:" เป็น "Subtotal;" ได้ ตัดอักขระท้ายที่ไม่ใช่ตัวอักษรหรือเลขทิ้งให้หมด
  // ต้องนับ \p{M} เป็นตัวอักษรด้วย ไม่งั้นสระท้ายคำโดนตัด "ยอดสุทธิ" จะเหลือ "ยอดสุทธ"
  const normalized = label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}%]+$/u, '')
    .trim();
  if (!normalized) return null;
  // คอลัมน์จำนวนชิ้นอยู่ซ้ายสุด เลขจึงหลงมาติดหน้าคำว่า "Subtotal:" ได้
  if (saysChargeIncluded(normalized) || ITEM_COUNT.test(normalized)) return 'info';
  const candidates = [
    normalized,
    normalized.replace(/^\d{1,2}\s+/, ''),
    // "ค่าบริกา ร 10%" ช่องว่างกลางคำไทยมาจากตัวอ่าน ไม่ใช่จากใบเสร็จ
    normalized.replace(/([\u0E00-\u0E7F])\s+(?=[\u0E00-\u0E7F])/g, '$1'),
    // ใบเสร็จบางเจ้าขึ้นต้นบรรทัดส่วนลดด้วยขีด ต้องยังจับได้
    normalized.replace(/^[-\u2013\u2014\u2022*]\s*/, ''),
  ];
  for (const { kind, words, suffix, anywhere } of SUMMARY) {
    for (const word of words) {
      if (candidates.some((text) => startsWithWord(text, word.toLowerCase()))) return kind;
    }
    for (const word of suffix ?? []) {
      if (candidates.some((text) => endsWithWord(text, word.toLowerCase()))) return kind;
    }
    for (const word of anywhere ?? []) {
      if (candidates.some((text) => hasWord(text, word.toLowerCase()))) return kind;
    }
  }
  return null;
}

/** ชื่ออาหารกับชื่อย่านที่ขึ้นต้นเหมือนบรรทัดสรุปพอดี */
const NOT_SUMMARY = /^(?:รวมมิตร|ภาษีเจริญ)/;

/**
 * ขึ้นต้นด้วยคำนี้ และคำจบตรงนั้นจริง
 * "gratin" ไม่ใช่ gratuity, "taxi" ไม่ใช่ tax และ "โอนิกิริ" ไม่ใช่การโอนเงิน
 */
function startsWithWord(text: string, word: string): boolean {
  if (!text.startsWith(word) || NOT_SUMMARY.test(text)) return false;
  const next = text.slice(word.length, word.length + 1);
  if (/^\p{M}$/u.test(next)) return false;
  return !(/[a-z]$/.test(word) && /^[a-z]$/.test(next));
}

/**
 * มีคำนี้อยู่ในข้อความแบบเป็นคำเต็ม
 *
 * ใช้กับคำอังกฤษเท่านั้น เพราะ OCR ชอบแถมขยะไว้หน้าบรรทัดสรุป
 * ของจริงที่เจอ: "ว Subtotal $51.25" กับ "(oN Balance Due 179.94"
 * ถ้าดูแค่คำขึ้นต้นจะจับไม่ได้เลย แล้วยอดภาษีกับยอดสุทธิจะหายไปทั้งบรรทัด
 *
 * ไทยใช้ไม่ได้เพราะไม่มีช่องว่างคั่นคำ สินค้าชื่อ "ซีฟู้ดรวม" จะกลายเป็นยอดรวมทันที
 * คำไทยจึงยังเทียบแบบขึ้นต้นอย่างเดียวเหมือนเดิม
 */
function hasWord(text: string, word: string): boolean {
  const at = text.indexOf(word);
  if (at < 0) return false;
  const before = at === 0 || text[at - 1] === ' ';
  const afterAt = at + word.length;
  const after = afterAt >= text.length || text[afterAt] === ' ';
  return before && after;
}

/**
 * ข้อความจบด้วยคำนี้ โดยต้องเป็นคำเต็ม ไม่ใช่ท้ายคำอื่น
 *
 * ถ้าเทียบแค่ "ลงท้ายด้วย" เฉยๆ สินค้าชื่อ "Chicken Strip" จะไปตรงกับ "tip"
 * จึงบังคับว่าต้องมีช่องว่างคั่นหน้าคำนั้น
 */
function endsWithWord(text: string, word: string): boolean {
  if (!text.endsWith(word)) return false;
  const before = text.length - word.length - 1;
  return before < 0 || text[before] === ' ';
}

function findShopName(lines: ReceiptLine[]): string | undefined {
  for (const line of lines.slice(0, 6)) {
    const text = collapse(line.text);
    if (HEADER_HINTS.test(text) || FOOTER_HINTS.test(text)) continue;
    if (PRICE_AT_END.test(text)) continue;
    if (text.replace(/[^\p{L}]/gu, '').length >= 3) return text;
  }
  return undefined;
}

/** ไม่มีค่าความมั่นใจส่งมา = ไม่ได้มาจาก OCR (เช่นในเทส) ให้ถือว่าเชื่อได้ */
function medianConfidence(lines: ReceiptLine[]): number {
  const scores = lines
    .map((line) => line.confidence)
    .filter((score): score is number => typeof score === 'number');
  if (scores.length === 0) return 100;
  const sorted = [...scores].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function sum(values: Money[]): Money {
  return values.reduce((total, value) => total + value, 0);
}

function collapse(text: string | undefined): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}
