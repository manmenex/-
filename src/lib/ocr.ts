import { parseBaht } from '../core/money';
import {
  MIN_CONFIDENCE,
  fillMissingCounts,
  fillMissingLines,
  parseReceipt,
  type ParsedReceipt,
  type ReceiptLine,
} from './receipt';
import { isFullCrop, toPixels, type CropRect } from './crop';
import { prepareForOcr, type PixelBox, type PrepStyle } from './image';
import type { Money } from '../core/types';

/**
 * ocr.ts — อ่านตัวเลขจากรูปบิลและสลิปโอน
 *
 * ขอบเขตที่ตั้งใจไว้ชัดๆ: ฟีเจอร์นี้ "เสนอตัวเลขให้เลือก" ไม่ใช่ "กรอกให้อัตโนมัติ"
 *
 * OCR บนรูปถ่ายบิลกระดาษความร้อนไม่มีทางแม่น 100% การแยกว่าบรรทัดไหนคือรายการ
 * ไหนคือยอดรวมยิ่งไม่แม่น ถ้าเดาผิดแล้วกรอกให้เงียบๆ ผู้ใช้จะเซ็นรับยอดผิด
 * โดยไม่รู้ตัว ซึ่งขัดกับหลักของแอปนี้ที่ยอมบล็อกการบันทึกดีกว่าปัดเศษกลบ
 * จึงคายออกมาเป็นตัวเลือกให้แตะยืนยันเสมอ ผิดก็แค่ไม่แตะ
 */

export interface AmountCandidate {
  /** จำนวนเงินเป็นสตางค์ */
  value: Money;
  /** ข้อความที่อ่านได้จริง ใช้แสดงให้ผู้ใช้เทียบกับรูป */
  raw: string;
  /** ยิ่งมากยิ่งน่าจะเป็นยอดเงิน ใช้เรียงลำดับเท่านั้น ไม่ได้แปลว่าถูก */
  score: number;
}

/** เลขจำนวนเต็มยาวกว่านี้ไม่ใช่ยอดเงินแล้ว เป็นเลขอ้างอิง/เลขบัญชี/เบอร์โทร */
const MAX_WHOLE_DIGITS = 7;
/** เสนอให้เลือกมากกว่านี้ก็เลือกไม่ไหว */
export const MAX_CANDIDATES = 6;

/**
 * ดึงตัวเลขที่ "น่าจะเป็นจำนวนเงิน" ออกจากข้อความที่ OCR อ่านได้
 *
 * แยกออกมาเป็นฟังก์ชันบริสุทธิ์เพราะนี่คือส่วนที่ตัดสินว่าผู้ใช้จะเห็นอะไร
 * และเป็นส่วนเดียวที่เทสได้จริงโดยไม่ต้องมีรูป
 */
export function extractAmounts(text: string): AmountCandidate[] {
  const seen = new Map<number, AmountCandidate>();

  for (const token of String(text ?? '').match(/\d[\d.,]*/g) ?? []) {
    const candidate = scoreToken(token);
    if (!candidate) continue;
    const existing = seen.get(candidate.value);
    if (!existing || candidate.score > existing.score) seen.set(candidate.value, candidate);
  }

  return [...seen.values()]
    .sort((a, b) => b.score - a.score || b.value - a.value)
    .slice(0, MAX_CANDIDATES);
}

function scoreToken(token: string): AmountCandidate | null {
  // OCR ชอบติดจุดหรือคอมมาท้ายมาด้วย ตัดทิ้งก่อน
  const trimmed = token.replace(/[.,]+$/, '');
  if (!/\d/.test(trimmed)) return null;

  const parts = trimmed.split('.');
  // "16.8.2569" เป็นวันที่ ไม่ใช่เงิน
  if (parts.length > 2) return null;

  const whole = parts[0];
  const frac = parts[1] ?? '';
  const digits = whole.replace(/,/g, '');
  if (digits.length === 0 || digits.length > MAX_WHOLE_DIGITS) return null;

  // เลขอ้างอิงมักขึ้นต้นด้วยศูนย์ ยอดเงินไม่ขึ้นต้นด้วยศูนย์นอกจาก 0.xx
  if (digits.length > 1 && digits.startsWith('0')) return null;

  const value = parseBaht(trimmed);
  if (value === null || value <= 0) return null;

  let score = 0;
  // ทศนิยมสองตำแหน่งคือสัญญาณที่ชัดที่สุดว่าเป็นจำนวนเงิน
  if (frac.length === 2) score += 40;
  else if (frac.length > 0) score += 5;
  // คั่นหลักพันถูกต้องตามรูปแบบ เช่น 2,360 — เลขอ้างอิงไม่ทำแบบนี้
  if (/^\d{1,3}(,\d{3})+$/.test(whole)) score += 20;
  // ยอดใหญ่กว่ามักเป็นยอดรวมมากกว่าราคารายการย่อย
  score += Math.min(20, digits.length * 4);

  return { value, raw: trimmed, score };
}

// ── ตัวอ่านจริง (โหลด tesseract แบบ lazy) ────────────────────────────────

/**
 * ไฟล์ของ tesseract เสิร์ฟจาก origin เดียวกับแอป ไม่พึ่ง CDN ภายนอก
 * จึงใช้ได้ตอนออฟไลน์ และไม่มีใครมาเปลี่ยนไฟล์ใต้เท้าเราทีหลัง
 * (ก๊อปมาจาก node_modules ตอน build ด้วย scripts/copy-ocr-assets.mjs)
 */
/**
 * ต้องเป็น URL เต็ม ไม่ใช่ path สัมพัทธ์
 *
 * corePath กับ langPath ถูกส่งเข้าไปให้ worker ใช้ ซึ่ง worker อยู่ที่ /ocr/worker.min.js
 * path สัมพัทธ์อย่าง "./ocr/" จะถูกคิดจากที่อยู่ของ worker กลายเป็น /ocr/ocr/ แล้วโหลดไม่เจอ
 * (แอปตั้ง base เป็น "./" เพราะ deploy อยู่ใต้ subpath /-/ ของ GitHub Pages)
 *
 * คิดตอนเรียกใช้ ไม่ใช่ตอนโหลดโมดูล เพราะ document ไม่มีใน environment ของเทส
 */
function ocrBase(): string {
  return new URL(`${import.meta.env.BASE_URL}ocr/`, document.baseURI).href;
}

/**
 * มีสองโหมด เพราะต้องการคนละอย่าง
 * - 'amount' อ่านเฉพาะตัวเลข ใช้อังกฤษตัวเดียว เร็วและแม่นกว่าสำหรับยอดบนสลิป
 * - 'receipt' อ่านข้อความไทยด้วย ต้องโหลดโมเดลไทยเพิ่ม ใช้ตอนแกะรายการในใบเสร็จ
 * เปิดค้างไว้ทีละโหมด สลับโหมดเมื่อไหร่ก็ปิดตัวเก่าทิ้ง worker กิน RAM หลายสิบเมกะไบต์
 */
type OcrMode = 'amount' | 'receipt';

let workerPromise: Promise<import('tesseract.js').Worker> | null = null;
let workerMode: OcrMode | null = null;

async function getWorker(mode: OcrMode) {
  if (workerPromise && workerMode !== mode) await releaseOcr();
  if (!workerPromise) {
    workerMode = mode;
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const base = ocrBase();
      const worker = await createWorker(mode === 'receipt' ? ['tha', 'eng'] : 'eng', 1, {
        workerPath: `${base}worker.min.js`,
        corePath: base,
        langPath: base,
        gzip: true,
      });
      if (mode === 'amount') {
        // อ่านเฉพาะตัวเลข ตัวอักษรไม่ได้ใช้และทำให้ผลเพี้ยนกว่าเดิม
        await worker.setParameters({ tessedit_char_whitelist: '0123456789.,' });
      }
      return worker;
    })().catch((error) => {
      workerPromise = null;
      workerMode = null;
      throw error;
    });
  }
  return workerPromise;
}

/** อ่านตัวเลขจากรูป คืนตัวเลือกให้ผู้ใช้แตะเลือกเอง */
export function readAmounts(image: Blob, crop?: CropRect): Promise<AmountCandidate[]> {
  return exclusive(() => amountsFrom(image, crop));
}

/** ปิดตัวอ่านเมื่อไม่ได้ใช้นานเท่านี้ เผื่อถ่ายใหม่แล้วอ่านซ้ำจะได้ไม่ต้องโหลดอีกรอบ */
const IDLE_MS = 20_000;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: number | undefined;

/**
 * ตัวอ่านมีตัวเดียว ใช้ทีละงาน
 *
 * ของเดิมแต่ละหน้าสั่งปิดตัวอ่านเองหลังอ่านเสร็จ ถ้ามีอีกงานใช้อยู่
 * งานนั้นจะไม่มีวันได้คำตอบ หน้าจอค้างที่ "กำลังอ่าน" ตลอดไป
 */
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    window.clearTimeout(idleTimer);
    try {
      return await job();
    } catch (error) {
      // ตัวอ่านที่พังแล้วใช้ต่อไม่ได้ รอบหน้าต้องเปิดใหม่
      await releaseOcr();
      throw error;
    } finally {
      idleTimer = window.setTimeout(() => {
        queue = queue.then(releaseOcr);
      }, IDLE_MS);
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

async function amountsFrom(image: Blob, crop?: CropRect): Promise<AmountCandidate[]> {
  const worker = await getWorker('amount');
  const { data } = await worker.recognize(image, await rectangleFor(image, crop));
  return extractAmounts(data.text);
}

/**
 * แปลงกรอบครอบตัดเป็นพิกัดพิกเซลให้ tesseract
 *
 * ครอบตัดช่วยให้แม่นขึ้นจริง เพราะ tesseract วิเคราะห์เค้าโครงหน้าก่อนอ่าน
 * โลโก้ ตราประทับ และลายน้ำบนหัวใบเสร็จทำให้มันแบ่งคอลัมน์ผิดได้
 * เลือกทั้งรูปก็ไม่ต้องสั่งอะไร จะได้ไม่ต้องถอดรหัสรูปซ้ำโดยเปล่าประโยชน์
 */
async function rectangleFor(image: Blob, crop?: CropRect) {
  if (isFullCrop(crop) || !crop) return {};
  const bitmap = await createImageBitmap(image);
  try {
    return { rectangle: toPixels(crop, bitmap.width, bitmap.height) };
  } finally {
    bitmap.close();
  }
}

/**
 * อ่านใบเสร็จทั้งใบ — ชื่อร้าน รายการ ค่าธรรมเนียม ยอดสุทธิ
 *
 * ขอผลแบบมีตำแหน่งบรรทัด (blocks) ไม่ใช่ข้อความล้วน เพราะต้องรู้ว่า
 * ชื่อรายการกับราคาอยู่บรรทัดเดียวกัน ข้อความล้วนจะปนกันจนแยกไม่ออก
 */
export function readReceipt(image: Blob, crop?: CropRect): Promise<ParsedReceipt> {
  return exclusive(() => receiptFrom(image, crop));
}

async function receiptFrom(image: Blob, crop?: CropRect): Promise<ParsedReceipt> {
  const worker = await getWorker('receipt');
  const prepared = await prepareForOcr(image, await pixelBoxFor(image, crop));

  /**
   * ลำดับที่จะลองอ่าน หยุดทันทีที่ได้ผลซึ่งยอดบวกลงตัว
   *
   * ไม่มีโหมดไหนดีที่สุดกับทุกใบ วัดจากใบจริงสองใบ: ใบ Thong-Urai โหมด 4
   * ได้ยอดตรง ส่วนใบ Day by Day โหมด 4 เหลือ 2 รายการ แต่โหมด 11 ได้ครบ
   * แบบเกลี่ยแสงขึ้นก่อนเฉพาะรูปมืด เพราะรูปที่ถ่ายมาดีอยู่แล้วไม่ต้องแตะ
   *
   * โหมด 6 = ทั้งรูปเป็นบล็อกเดียว, 4 = คอลัมน์เดียวตัวอักษรหลายขนาด, 11 = กระจาย
   */
  const first: PrepStyle = prepared.dim ? 'flat' : 'raw';
  const second: PrepStyle = prepared.dim ? 'raw' : 'flat';
  const attempts: [PrepStyle, PageMode][] = [
    [first, '6'],
    [first, '11'],
    [second, '6'],
    [first, '4'],
  ];

  const blobs = new Map<PrepStyle, Promise<Blob>>();
  const read = async (style: PrepStyle, mode: PageMode) => {
    if (!blobs.has(style)) blobs.set(style, prepared.render(style));
    await worker.setParameters({ tessedit_pageseg_mode: mode as never });
    const { data } = await worker.recognize(await blobs.get(style)!, {}, { text: true, blocks: true });
    return linesOf(data);
  };

  let best: ParsedReceipt | null = null;
  let main: ReceiptLine[] = [];
  const consider = (lines: ReceiptLine[]) => {
    const next = parseReceipt(lines);
    if (!best || scoreParse(next) > scoreParse(best)) best = next;
    return settled(best);
  };
  for (const [style, mode] of attempts) {
    const lines = await read(style, mode);
    if (consider(lines)) {
      const done = best!;
      const unclear = done.items.some((item) => item.quantityUnsure);
      if (mode === '11' || !(unclear || totalOnly(done))) return done;
      const again = await read(style, '11');
      const sure = totalOnly(done) ? doubleCheck(done, fillMissingLines(lines, again)) : done;
      return unclear ? recount(sure, fillMissingCounts(lines, again)) : sure;
    }
    if (mode === '11') {
      if (consider(fillMissingLines(main, lines))) return best!;
      // สองแบบแล้วยังไม่ได้เรื่อง รูปเสียเกินอ่าน ลองต่อก็แค่ให้ผู้ใช้รอนานขึ้น
      if (best!.confidence < HOPELESS) break;
    } else if (main.length === 0) {
      main = lines;
    }
  }
  // ไม้สุดท้าย ไม่เอาขึ้นก่อนเพราะวัดแล้วมันทำรูปที่ถ่ายมาดีแย่ลงชัดเจน
  if (best!.confidence < MIN_CONFIDENCE) consider(await read('binary', '6'));
  return best!;
}

/** ยอดลงตัวโดยไม่เห็นค่าธรรมเนียมหรือส่วนลดเลย */
const totalOnly = (parsed: ParsedReceipt) =>
  parsed.serviceCharge === undefined && parsed.vat === undefined && parsed.discount === undefined;

/**
 * บวกลงตัวกับ "ยอดรวม" แล้ว แต่บรรทัดค่าบริการข้างล่างอาจหลุดไปทั้งบรรทัด
 * แบบนั้นยอดจะขาดไปโดยที่ทุกอย่างดูถูกต้อง จึงมองซ้ำอีกรอบก่อนยืนยัน
 */
function doubleCheck(first: ParsedReceipt, lines: ReceiptLine[]): ParsedReceipt {
  const second = parseReceipt(lines);
  if (second.total === first.total) return first;
  return second.reconciled ? second : { ...first, reconciled: false };
}

/** รับเลขจำนวนที่เพิ่งมองเห็น เฉพาะเมื่อรายการกับยอดยังเป็นชุดเดิมทุกบรรทัด */
function recount(first: ParsedReceipt, lines: ReceiptLine[]): ParsedReceipt {
  const next = parseReceipt(lines);
  const amounts = (parsed: ParsedReceipt) => parsed.items.map((item) => item.lineTotal).join();
  const unsure = (parsed: ParsedReceipt) => parsed.items.filter((item) => item.quantityUnsure).length;
  if (amounts(next) !== amounts(first) || unsure(next) >= unsure(first)) return first;
  return { ...first, items: next.items, numberColumn: next.numberColumn };
}

/** ความมั่นใจต่ำกว่านี้หลังลองสองแบบ คือแทบไม่เห็นตัวหนังสือ */
const HOPELESS = 50;

type PageMode = '6' | '4' | '11';

/** ได้ผลที่ดีพอจะหยุดหาแล้ว ไม่ต้องเสียเวลาอ่านซ้ำอีก */
function settled(parsed: ParsedReceipt): boolean {
  return convincing(parsed) && parsed.reconciled;
}

/** น้อยกว่านี้ยังดูไม่ออกว่าอ่านได้จริงหรือฟลุก */
const ENOUGH_ITEMS = 3;

/**
 * ผลรอบแรกถึงเกณฑ์ที่จะเอาไปเสนอให้ติ๊กได้ ไม่ต้องเสียเวลาอ่านซ้ำ
 *
 * ไม่ใช้ "ยอดตรงกัน" เป็นเงื่อนไข เพราะใบที่อ่านดีแต่มีบรรทัดเดียวเพี้ยน
 * ก็ยอดไม่ตรงแล้ว ถ้าเอามาเป็นเงื่อนไขจะอ่านซ้ำแทบทุกใบโดยไม่ได้อะไร
 * ใช้เกณฑ์เดียวกับที่ใช้ตัดสินว่าจะเตือนผู้ใช้หรือไม่
 */
function convincing(parsed: ParsedReceipt): boolean {
  return parsed.confidence >= MIN_CONFIDENCE && parsed.items.length >= ENOUGH_ITEMS;
}

/**
 * ให้คะแนนผลการอ่าน ไว้เลือกระหว่างสองรอบ
 *
 * "ยอดตรงกัน" เป็นสัญญาณที่หนักที่สุด แต่เชื่อเดี่ยวๆ ไม่ได้
 * เพราะผลที่อ่านได้รายการเดียวจะตรงกับตัวมันเองเสมอ ซึ่งแปลว่าอ่านพลาด ไม่ใช่อ่านดี
 * จึงนับให้เฉพาะตอนมีรายการมากพอ แล้วใช้จำนวนรายการเป็นตัวตัดสินรองลงมา
 */
export function scoreParse(parsed: ParsedReceipt): number {
  /**
   * รายการที่ "ชื่อเป็นตัวเลขล้วน" ไม่นับว่าอ่านได้
   *
   * บางโหมดแบ่งหน้าแยกชื่อกับราคาไปคนละบรรทัด ผลที่ได้จึงเหลือแต่ตัวเลข
   * ซึ่งบวกกันลงตัวง่ายมากเพราะไม่มีบรรทัดสรุปให้ขัด แล้วได้ "ตรงกัน" แบบปลอมๆ
   * วัดจากใบจริงสองใบ: โหมดที่ชื่อครบให้ยอด 7.55 กับ 179.94 ซึ่งถูก
   * ส่วนโหมดที่ชื่อเป็นตัวเลขให้ 6.00 กับ 167.00 แล้วบอกว่าตรงกัน
   */
  const named = parsed.items.filter((item) => /\p{L}{2}/u.test(item.name)).length;
  const readable = parsed.items.length === 0 ? 0 : named / parsed.items.length;
  const trusted = parsed.reconciled && parsed.items.length >= ENOUGH_ITEMS && readable >= 0.5;
  return (trusted ? 1000 : 0) + Math.min(named, 30) * 10 + parsed.confidence / 10;
}

/** กรอบครอบตัดเป็นพิกเซล */
async function pixelBoxFor(image: Blob, crop?: CropRect): Promise<PixelBox> {
  const bitmap = await createImageBitmap(image);
  try {
    if (isFullCrop(crop) || !crop) {
      return { left: 0, top: 0, width: bitmap.width, height: bitmap.height };
    }
    return toPixels(crop, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/**
 * แปลงผลจาก tesseract เป็นบรรทัดพร้อมตำแหน่งคำ
 *
 * ต้องเอาตำแหน่งแนวนอนของทุกคำไปด้วย ใบเสร็จเป็นตาราง ตัวแกะต้องรู้ว่า
 * ตัวเลขไหนอยู่คอลัมน์ยอดเงิน ตัวไหนอยู่คอลัมน์ราคาต่อหน่วย
 * และภาษาไทยที่ถูกซอยเป็นตัวๆ ต้องใช้ระยะห่างประกอบกลับเป็นคำ
 */
function linesOf(data: { blocks?: unknown }): ReceiptLine[] {
  const lines: ReceiptLine[] = [];
  type Box = { x0?: number; x1?: number; y0?: number; y1?: number };
  type Word = { text?: string; bbox?: Box };
  type Line = { text?: string; bbox?: Box; words?: Word[]; confidence?: number };
  type Para = { lines?: Line[] };
  type Block = { paragraphs?: Para[] };
  for (const block of (data.blocks as Block[] | null | undefined) ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const text = String(line.text ?? '').trim();
        if (!text) continue;
        const words = (line.words ?? [])
          .map((word) => ({
            text: String(word.text ?? ''),
            x0: word.bbox?.x0 ?? 0,
            x1: word.bbox?.x1 ?? 0,
          }))
          .filter((word) => word.text);
        // ใช้กึ่งกลางบรรทัด ตัวไทยกับตัวเลขสูงไม่เท่ากัน ขอบบนของบรรทัดเดียวกันจึงต่างกันมาก
        const top = line.bbox?.y0 ?? lines.length;
        const height = Math.max(0, (line.bbox?.y1 ?? top) - top);
        lines.push({ text, y: top + height / 2, height, words, confidence: line.confidence });
      }
    }
  }
  return lines;
}

/** ปล่อย worker ทิ้ง — กิน RAM หลายสิบเมกะไบต์ ไม่ควรค้างไว้หลังใช้เสร็จ */
async function releaseOcr(): Promise<void> {
  if (!workerPromise) return;
  const pending = workerPromise;
  workerPromise = null;
  workerMode = null;
  try {
    await (await pending).terminate();
  } catch {
    // ปล่อยไม่สำเร็จก็ไม่มีอะไรให้ทำต่อ
  }
}
