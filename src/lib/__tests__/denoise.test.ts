import { describe, expect, it } from 'vitest';
import { denoise, grainOf, rescueDark } from '../denoise';

/** ตัวสุ่มแบบตั้งต้นได้ เทสต์จะได้ผลเดิมทุกครั้ง */
function noise(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  return () => Array.from({ length: 12 }, next).reduce((a, b) => a + b, 0) - 6;
}

const W = 160;
const H = 120;
/** กระดาษมืดกับเส้นหมึกแนวตั้งหนา 3 จุด ทุก 20 จุด */
const isInk = (x: number) => x % 20 >= 9 && x % 20 < 12;

function scene(paper: number, ink: number, sigma: number) {
  const random = noise(7);
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let at = 0; at < W * H; at += 1) {
    const value = (isInk(at % W) ? ink : paper) + random() * sigma;
    rgba.set([value, value, value, 255], at * 4);
  }
  return rgba;
}

const spread = (values: number[]) => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
};

describe('กู้รูปมืดรูปเดียว', () => {
  it('รูปที่สว่างพออยู่แล้วไม่แตะเลย', async () => {
    expect(await rescueDark(scene(210, 40, 4), W, H)).toBeNull();
  });

  it('รูปมืดออกมาสว่าง เม็ดลดลง และเส้นหมึกยังคม', async () => {
    const out = (await rescueDark(scene(32, 6, 5), W, H))!;
    const paper: number[] = [];
    const ink: number[] = [];
    for (let y = 8; y < H - 8; y += 1) {
      for (let x = 8; x < W - 8; x += 1) {
        if (x % 20 === 10) ink.push(out.data[y * W + x]);
        if (x % 20 === 0) paper.push(out.data[y * W + x]);
      }
    }
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean(paper)).toBeGreaterThan(150);
    expect(mean(ink)).toBeLessThan(mean(paper) * 0.4);
    // เร่งแสง 6 เท่าโดยไม่ลบเม็ด จะแกว่งราว 30
    expect(spread(paper)).toBeLessThan(15);
  });

  it('วัดความแรงของจุดรบกวนได้ใกล้ของจริง', () => {
    const random = noise(3);
    const flat = Float32Array.from({ length: W * H }, () => 60 + random() * 6);
    expect(grainOf(flat, W, H)).toBeGreaterThan(5);
    expect(grainOf(flat, W, H)).toBeLessThan(7);
  });

  it('พื้นเรียบสนิทไม่เปลี่ยนค่า แม้ที่ขอบรูป', async () => {
    const out = await denoise(new Float32Array(40 * 30).fill(20), 40, 30, 2);
    expect(Math.max(...out)).toBeCloseTo(20, 3);
    expect(Math.min(...out)).toBeCloseTo(20, 3);
  });
});
