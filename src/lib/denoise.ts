import type { GrayImage } from './binarize';
import { readLight, type LightReading } from './enhance';

/**
 * denoise.ts — กู้รูปมืดที่มีอยู่รูปเดียว (เลือกจากคลัง หรือถ่ายด้วยกล้องของเครื่อง)
 *
 * กล้องในแอปรวมหลายเฟรมให้จุดรบกวนหักล้างกันได้ แต่รูปเดียวไม่มีเฟรมอื่นมาช่วย
 * จึงหาจุดอื่น "ในรูปเดียวกัน" ที่ลายรอบๆ คล้ายกันมาเฉลี่ยแทน (non-local means)
 * เส้นตัวอักษรเฉลี่ยกับเส้น กระดาษเฉลี่ยกับกระดาษ ขอบจึงไม่เบลอเหมือนเกลี่ยทั้งรูป
 */

/** กระดาษมืดกว่านี้ต้องกู้ก่อนบีบอัด */
const DARK_PAPER = 48;
/** ความสว่างของกระดาษหลังกู้ */
const TARGET_PAPER = 205;
const MAX_GAIN = 24;

/** มองหาจุดที่คล้ายกันไกลแค่ไหน และเทียบลายรอบจุดกว้างแค่ไหน */
const SEARCH = 5;
const PATCH = 2;
/** ยอมให้ต่างกันได้กี่เท่าของจุดรบกวน ก่อนเลิกนับว่าคล้าย */
const STRENGTH = 0.75;

export function isTooDark(light: LightReading): boolean {
  return light.paper < DARK_PAPER;
}

/** เฉลี่ยกับจุดที่ลายรอบๆ คล้ายกัน sigma = ความแรงของจุดรบกวน หน่วยเดียวกับ data */
export async function denoise(
  data: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Promise<Float32Array> {
  const size = width * height;
  const total = new Float32Array(size);
  const weight = new Float32Array(size);
  const difference = new Float32Array(size);
  const columns = new Float32Array(width);
  const limit = 1 / (STRENGTH * STRENGTH * sigma * sigma);
  const area = (2 * PATCH + 1) ** 2;

  // จุดคู่หนึ่งคล้ายกันเท่ากันทั้งไปและกลับ คิดครึ่งเดียวของทิศทางทั้งหมดก็พอ
  for (let dy = 0; dy <= SEARCH; dy += 1) {
    for (let dx = dy === 0 ? 1 : -SEARCH; dx <= SEARCH; dx += 1) {
      // ใช้เวลาหลายวินาทีบนมือถือ ต้องปล่อยให้จอขยับได้ระหว่างทาง
      await new Promise((resolve) => setTimeout(resolve, 0));
      const left = Math.max(0, -dx);
      const right = Math.min(width, width - dx);
      const bottom = height - dy;
      const shift = dy * width + dx;
      for (let y = 0; y < bottom; y += 1) {
        for (let x = left, at = y * width + left; x < right; x += 1, at += 1) {
          const gap = data[at] - data[at + shift];
          difference[at] = gap * gap;
        }
      }
      columns.fill(0);
      for (let y = 0; y < Math.min(PATCH, bottom); y += 1) {
        for (let x = left; x < right; x += 1) columns[x] += difference[y * width + x];
      }
      for (let y = 0; y < bottom; y += 1) {
        const enter = y + PATCH;
        const leave = y - PATCH - 1;
        for (let x = left; x < right; x += 1) {
          if (enter < bottom) columns[x] += difference[enter * width + x];
          if (leave >= 0) columns[x] -= difference[leave * width + x];
        }
        let window = 0;
        for (let x = left; x < Math.min(right, left + PATCH); x += 1) window += columns[x];
        for (let x = left, at = y * width + left; x < right; x += 1, at += 1) {
          if (x + PATCH < right) window += columns[x + PATCH];
          if (x - PATCH - 1 >= left) window -= columns[x - PATCH - 1];
          // หักส่วนต่างที่มาจากจุดรบกวนล้วนๆ ออกก่อน เหลือแต่ความต่างของลายจริง
          const gap = Math.max(0, window / area - 2 * sigma * sigma);
          const score = gap * limit;
          if (score > 6) continue;
          const alike = Math.exp(-score);
          total[at] += alike * data[at + shift];
          weight[at] += alike;
          total[at + shift] += alike * data[at];
          weight[at + shift] += alike;
        }
      }
    }
  }
  for (let at = 0; at < size; at += 1) total[at] = (total[at] + data[at]) / (weight[at] + 1);
  return total;
}

/**
 * ความแรงของจุดรบกวน วัดจากความแกว่งในช่องเล็กๆ ที่เรียบที่สุดของรูป
 *
 * ไม่ใช้ค่าจาก readLight เพราะรูปจากมือถือผ่าน JPEG มาแล้ว จุดติดกันจึงคล้ายกัน
 * ตัวกรองที่ดูความต่างของจุดข้างเคียงเห็นแค่ราวครึ่งเดียวของที่มีจริง
 * ดูเฉพาะช่องที่สว่างแบบกระดาษ และเอาช่องที่นิ่งกว่า ช่องที่มีตัวหนังสือแกว่งแรงกว่าเสมอ
 * ถ้านับปนกัน บิลที่ตัวหนังสือแน่นจะถูกเกลี่ยแรงจนเส้นหาย
 */
export function grainOf(data: Float32Array, width: number, height: number): number {
  const cell = 8;
  const cells: { mean: number; spread: number }[] = [];
  for (let top = 0; top + cell <= height; top += cell * 2) {
    for (let left = 0; left + cell <= width; left += cell * 2) {
      let sum = 0;
      let squares = 0;
      for (let y = top; y < top + cell; y += 1) {
        for (let x = left; x < left + cell; x += 1) {
          const value = data[y * width + x];
          sum += value;
          squares += value * value;
        }
      }
      const mean = sum / (cell * cell);
      cells.push({ mean, spread: Math.sqrt(Math.max(0, squares / (cell * cell) - mean * mean)) });
    }
  }
  if (cells.length === 0) return 0;
  cells.sort((a, b) => a.mean - b.mean);
  const paper = cells[Math.floor(cells.length * 0.9)].mean;
  const spreads = cells
    .filter((entry) => entry.mean >= paper * 0.6)
    .map((entry) => entry.spread)
    .sort((a, b) => a - b);
  return spreads[Math.floor(spreads.length * 0.35)];
}

/**
 * รูปมืด → รูปเทาที่สว่างและสะอาด พร้อมบีบอัดเก็บ คืน null เมื่อรูปสว่างพออยู่แล้ว
 *
 * ต้องทำก่อนบีบเป็น JPEG ในที่มืดหมึกต่างจากกระดาษแค่สิบกว่าระดับ
 * ซึ่งน้อยกว่าที่ JPEG ยอมทิ้ง บีบก่อนแล้วค่อยเร่งแสงจะได้แต่ตาราง 8x8
 */
export async function rescueDark(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<GrayImage | null> {
  // เก็บทศนิยมไว้ ปัดเป็นจำนวนเต็มตอนนี้จะเสียรายละเอียดในส่วนที่มืดไปเปล่าๆ
  const gray = new Float32Array(width * height);
  const rounded = new Uint8ClampedArray(width * height);
  for (let at = 0; at < gray.length; at += 1) {
    const from = at * 4;
    gray[at] = (rgba[from] * 299 + rgba[from + 1] * 587 + rgba[from + 2] * 114) / 1000;
    rounded[at] = gray[at];
  }
  const light = readLight({ data: rounded, width, height });
  if (!isTooDark(light)) return null;

  const sigma = Math.max(0.8, grainOf(gray, width, height));
  const clean = await denoise(gray, width, height, sigma);
  const gain = Math.min(MAX_GAIN, TARGET_PAPER / Math.max(1, light.paper));
  const data = new Uint8ClampedArray(clean.length);
  for (let at = 0; at < clean.length; at += 1) data[at] = clean[at] * gain;
  return { data, width, height };
}
