import type { GrayImage } from './binarize';

/**
 * frameStack.ts — รวมหลายเฟรมเป็นรูปเดียว ให้ถ่ายในที่มืดแล้วยังอ่านออก
 *
 * จุดรบกวนในที่มืดสุ่มใหม่ทุกเฟรม แต่ตัวหนังสืออยู่ที่เดิม เฉลี่ย 8 เฟรม
 * จุดรบกวนจึงเหลือราวหนึ่งในสาม ขณะที่ตัวหนังสือคมเท่าเดิม
 * แต่มือคนสั่น ต้องเลื่อนแต่ละเฟรมให้ทับกันก่อน ไม่งั้นได้รูปเบลอแทน
 */
export interface Shift {
  x: number;
  y: number;
}

/**
 * หาว่าเฟรมนี้เลื่อนไปจากเฟรมหลักเท่าไร
 *
 * เทียบความต่างจากค่าเฉลี่ย ไม่ใช่ค่าดิบ เพราะกล้องปรับแสงเองระหว่างเฟรม
 * รับรูปย่อเข้ามา ส่วนที่ละเอียดกว่าหนึ่งช่องของรูปย่อเป็นหน้าที่ของ refine
 */
export function findShift(base: GrayImage, frame: GrayImage, reach: number): Shift {
  const offset = mean(frame.data) - mean(base.data);
  const cost = (dx: number, dy: number) => {
    let total = 0;
    let count = 0;
    for (let y = reach; y < base.height - reach; y += 3) {
      for (let x = reach; x < base.width - reach; x += 3) {
        const other = frame.data[(y + dy) * frame.width + x + dx] - offset;
        total += Math.abs(other - base.data[y * base.width + x]);
        count += 1;
      }
    }
    return count === 0 ? Infinity : total / count;
  };

  let best: Shift = { x: 0, y: 0 };
  let lowest = Infinity;
  // ลองทุกช่อง ข้ามช่องแล้วพลาดได้ เส้นตัวอักษรในรูปย่อหนาแค่หนึ่งถึงสองช่อง
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const value = cost(dx, dy);
      if (value < lowest) {
        lowest = value;
        best = { x: dx, y: dy };
      }
    }
  }
  return best;
}

function mean(data: ArrayLike<number>): number {
  let total = 0;
  for (let index = 0; index < data.length; index += 1) total += data[index];
  return data.length === 0 ? 0 : total / data.length;
}

/** กระดาษควรสว่างประมาณนี้หลังรวมเฟรม */
const TARGET_PAPER = 215;
/** เร่งเกินนี้ได้แต่จุดรบกวน ไม่ได้ตัวหนังสือเพิ่ม */
const MAX_GAIN = 24;

/** สะสมทีละเฟรม ไม่เก็บทุกเฟรมไว้พร้อมกัน เฟรมละหลายสิบเมกะไบต์ มือถือไม่ไหว */
export class FrameStack {
  private readonly total: Float32Array;
  private readonly hits: Uint8Array;
  frames = 0;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.total = new Float32Array(width * height * 3);
    this.hits = new Uint8Array(width * height);
  }

  add(rgba: ArrayLike<number>, shift: Shift): void {
    const { width, height, total, hits } = this;
    this.frames += 1;
    for (let y = 0; y < height; y += 1) {
      const from = y + shift.y;
      if (from < 0 || from >= height) continue;
      for (let x = 0; x < width; x += 1) {
        const fromX = x + shift.x;
        if (fromX < 0 || fromX >= width) continue;
        const at = y * width + x;
        const source = (from * width + fromX) * 4;
        total[at * 3] += rgba[source];
        total[at * 3 + 1] += rgba[source + 1];
        total[at * 3 + 2] += rgba[source + 2];
        hits[at] += 1;
      }
    }
  }

  /**
   * ขยับให้ตรงระดับพิกเซลเต็ม
   * รูปย่อบอกได้หยาบสุดหนึ่งช่อง ซึ่งเท่ากับหกเจ็ดพิกเซลของรูปจริง หนากว่าเส้นตัวอักษร
   * เทียบเฉพาะแถบกลางรูปแบบเว้นบรรทัด พอให้รู้ตำแหน่งโดยไม่ต้องรอนาน
   */
  refine(rgba: ArrayLike<number>, near: Shift, radius: number): Shift {
    const { width, height, total, hits } = this;
    const margin = radius + Math.max(Math.abs(near.x), Math.abs(near.y)) + 1;
    const cost = (dx: number, dy: number) => {
      let sum = 0;
      let count = 0;
      for (let y = Math.max(margin, height >> 2); y < Math.min(height - margin, (height * 3) >> 2); y += 7) {
        for (let x = Math.max(margin, width >> 2); x < Math.min(width - margin, (width * 3) >> 2); x += 5) {
          const at = y * width + x;
          const known = total[at * 3 + 1] / Math.max(1, hits[at]);
          sum += Math.abs(rgba[((y + dy) * width + x + dx) * 4 + 1] - known);
          count += 1;
        }
      }
      return count === 0 ? Infinity : sum / count;
    };
    let best = near;
    let lowest = Infinity;
    for (let dy = near.y - radius; dy <= near.y + radius; dy += 1) {
      for (let dx = near.x - radius; dx <= near.x + radius; dx += 1) {
        const value = cost(dx, dy);
        if (value < lowest) {
          lowest = value;
          best = { x: dx, y: dy };
        }
      }
    }
    return best;
  }

  /**
   * ความสว่างของส่วนที่สว่างสุดในรูป (ตัดปลายสุดทิ้งกันแสงสะท้อน)
   * ใช้ค่ากลางไม่ได้ ใบเล็กบนโต๊ะมืดจะถูกเร่งจนกระดาษล้นขาวและตัวหนังสือบางลง
   */
  private brightest(): number {
    const { total, hits } = this;
    const levels: number[] = [];
    const jump = Math.max(1, Math.floor(hits.length / 20000));
    for (let at = 0; at < hits.length; at += jump) {
      levels.push(total[at * 3 + 1] / Math.max(1, hits[at]));
    }
    levels.sort((a, b) => a - b);
    return levels[Math.floor(levels.length * 0.95)] ?? 0;
  }

  /**
   * เฉลี่ยแล้วเร่งให้สว่างในขั้นเดียว
   * ต้องเร่งก่อนปัดเป็นเลข 0-255 รูปมืดมีแค่สิบกว่าระดับ ปัดก่อนแล้วรายละเอียดหายหมด
   */
  finish(): Uint8ClampedArray {
    const { total, hits } = this;
    const gain = Math.min(MAX_GAIN, Math.max(1, TARGET_PAPER / Math.max(1, this.brightest())));
    const out = new Uint8ClampedArray(hits.length * 4);
    for (let at = 0; at < hits.length; at += 1) {
      const scale = gain / Math.max(1, hits[at]);
      out[at * 4] = total[at * 3] * scale;
      out[at * 4 + 1] = total[at * 3 + 1] * scale;
      out[at * 4 + 2] = total[at * 3 + 2] * scale;
      out[at * 4 + 3] = 255;
    }
    return out;
  }
}
