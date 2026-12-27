import { describe, expect, it } from 'vitest';
import { toGray } from '../binarize';
import { hintFor } from '../camera';
import { flattenLight, needsEnhance, readLight } from '../enhance';
import { FrameStack, findShift } from '../frameStack';
import { detectPaper } from '../paperEdge';

/**
 * camera.test.ts — ถ่ายบิลในที่แสงน้อย
 *
 * บั๊กที่กันไว้ในชุดนี้เจอจากการป้อนวิดีโอมืดและมือสั่นให้กล้องในแอปจริง
 * ก่อนแก้อ่านได้ 0 จาก 5 รายการ หลังแก้ครบทุกรายการทั้ง 5 ใบที่ลอง
 */

/** สุ่มแบบกำหนดเมล็ด ผลต้องเหมือนเดิมทุกครั้งที่รัน */
function randomizer(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const WIDTH = 120;
const HEIGHT = 160;

/** กระดาษมีเส้นหมึกไม่ซ้ำคาบ ถ่ายโดยมือเลื่อนไป (dx, dy) พร้อมจุดรบกวน */
function shot(paper: number, dx: number, dy: number, noise: number, seed: number) {
  const random = randomizer(seed);
  const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const px = x - dx;
      const py = y - dy;
      const ink = py % 17 < 3 && (px * 7 + Math.floor(py / 17) * 31) % 23 < 9;
      const value = (ink ? paper * 0.15 : paper) + (random() - 0.5) * noise;
      const at = (y * WIDTH + x) * 4;
      rgba[at] = rgba[at + 1] = rgba[at + 2] = value;
      rgba[at + 3] = 255;
    }
  }
  return rgba;
}

const grayOf = (rgba: Uint8ClampedArray) => toGray(rgba, WIDTH, HEIGHT);

describe('จัดเฟรมให้ทับกัน', () => {
  it.each([
    [0, 0],
    [3, -2],
    [-4, 5],
    [6, 6],
  ])('มือเลื่อนไป (%i, %i) หาเจอแม้มีจุดรบกวน', (dx, dy) => {
    const base = grayOf(shot(60, 0, 0, 20, 1));
    expect(findShift(base, grayOf(shot(60, dx, dy, 20, 2)), 8)).toEqual({ x: dx, y: dy });
  });

  it('แสงเปลี่ยนระหว่างเฟรมไม่ทำให้หลง', () => {
    const base = grayOf(shot(60, 0, 0, 10, 1));
    expect(findShift(base, grayOf(shot(72, 2, 1, 10, 2)), 8)).toEqual({ x: 2, y: 1 });
  });
});

describe('รวมเฟรม', () => {
  const merge = (frames: number, paper = 30) => {
    const stack = new FrameStack(WIDTH, HEIGHT);
    for (let index = 0; index < frames; index += 1) {
      const dx = index % 3;
      stack.add(shot(paper, dx, 0, 24, index + 1), { x: dx, y: 0 });
    }
    return grayOf(stack.finish());
  };

  it('ยิ่งหลายเฟรมจุดรบกวนยิ่งน้อย', () => {
    expect(readLight(merge(8)).noise).toBeLessThan(readLight(merge(1)).noise * 0.6);
  });

  it('รูปที่มืดจนกระดาษเหลือไม่ถึง 10 ยังถูกเร่งจนอ่านได้', () => {
    const stack = new FrameStack(WIDTH, HEIGHT);
    for (let index = 0; index < 8; index += 1) stack.add(shot(9, 0, 0, 3, index + 1), { x: 0, y: 0 });
    expect(readLight(grayOf(stack.finish())).paper).toBeGreaterThan(170);
  });

  it('ใบเล็กบนโต๊ะมืดไม่ถูกเร่งจนกระดาษล้นขาว', () => {
    const rgba = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const onPaper = x > 40 && x < 85 && y > 50 && y < 110;
        rgba.fill(onPaper ? 80 : 4, (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 3);
      }
    }
    const stack = new FrameStack(WIDTH, HEIGHT);
    stack.add(rgba, { x: 0, y: 0 });
    expect(stack.finish()[(80 * WIDTH + 60) * 4]).toBeLessThan(240);
  });
});

describe('ปรับแสงก่อนอ่าน', () => {
  it('เม็ดจุดบนพื้นกระดาษถูกดันเป็นขาว หมึกยังดำ', () => {
    const { data } = flattenLight(grayOf(shot(200, 0, 0, 50, 3)));
    let white = 0;
    let black = 0;
    for (const value of data) {
      if (value > 235) white += 1;
      if (value < 90) black += 1;
    }
    expect(white / data.length).toBeGreaterThan(0.7);
    expect(black / data.length).toBeGreaterThan(0.02);
  });

  it('สว่างพอแต่จุดรบกวนแรง ก็ต้องปรับก่อนอ่าน', () => {
    expect(needsEnhance({ paper: 200, evenness: 0.9, sharpness: 0.2, noise: 0.06 })).toBe(true);
    expect(needsEnhance({ paper: 200, evenness: 0.9, sharpness: 0.2, noise: 0.01 })).toBe(false);
  });
});

describe('คำแนะนำตอนเล็งกล้อง', () => {
  const good = { paper: 200, evenness: 0.9, sharpness: 0.2, noise: 0.005 };
  it.each([
    ['ready', {}],
    ['dark', { paper: 40 }],
    ['blurry', { sharpness: 0.02 }],
    ['shadow', { evenness: 0.2 }],
    // มืดและเบลอพร้อมกัน บอกเรื่องแสงก่อน เพราะแก้แสงแล้วมักหายเบลอเอง
    ['dark', { paper: 40, sharpness: 0.01 }],
    // จุดรบกวนไม่ใช่ความคม
    ['blurry', { sharpness: 0.12, noise: 0.03 }],
  ] as const)('%s', (expected, change) => {
    expect(hintFor({ ...good, ...change })).toBe(expected);
  });
});

describe('ครอบกระดาษที่แสงเข้าข้างเดียว', () => {
  const lit = (shade: number, seed = 4) => {
    const random = randomizer(seed);
    const rgba = new Uint8ClampedArray(200 * 200 * 4);
    for (let y = 0; y < 200; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        const onPaper = x >= 30 && x < 170 && y >= 20 && y < 180;
        const light = onPaper ? 220 * (1 - (shade * (x - 30)) / 140) : 25;
        rgba.fill(light + (random() - 0.5) * 6, (y * 200 + x) * 4, (y * 200 + x) * 4 + 3);
      }
    }
    return rgba;
  };

  it.each([0, 0.3, 0.5, 0.65])('ฝั่งขวามืดลง %f คอลัมน์ราคายังอยู่ในกรอบ', (shade) => {
    const rect = detectPaper(lit(shade), 200, 200)!;
    expect(rect.x).toBeCloseTo(0.15, 1);
    expect(rect.x + rect.width).toBeGreaterThan(0.83);
    expect(rect.x + rect.width).toBeLessThan(0.88);
  });
});
