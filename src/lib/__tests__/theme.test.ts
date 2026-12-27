import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME,
  MIN_CONTRAST,
  THEME_ORDER,
  buildPalette,
  contrast,
  paletteOf,
  parseHex,
  type Palette,
  type Rgb,
} from '../theme';

const TEXT = ['ink', 'ink-soft', 'ink-faint', 'accent', 'owed', 'settled'];
const SURFACES = ['canvas', 'paper', 'paper-sunk', 'accent-soft', 'owed-soft'];

function weakest({ tokens }: Palette): number {
  const pairs = TEXT.flatMap((text) => SURFACES.map((on) => contrast(tokens[text], tokens[on])));
  return Math.min(
    ...pairs,
    contrast(tokens['on-accent'], tokens.accent),
    contrast(tokens['on-accent'], tokens['accent-strong']),
  );
}

describe('ธีม', () => {
  it('"ตามเครื่อง" ไม่ทับสีเดิม แบบอื่นมีสีครบทุกตัว', () => {
    expect(paletteOf(DEFAULT_THEME)).toBeNull();
    for (const id of THEME_ORDER.filter((entry) => entry !== 'auto')) {
      expect(Object.keys(paletteOf({ ...DEFAULT_THEME, id })!.tokens)).toHaveLength(14);
    }
  });

  it.each(THEME_ORDER.filter((id) => id !== 'auto'))('ธีม %s ตัวหนังสืออ่านออกบนทุกพื้น', (id) => {
    expect(weakest(paletteOf({ ...DEFAULT_THEME, id })!)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });

  it('ขาวเป็นขาวจริง ดำเป็นดำจริง', () => {
    expect(paletteOf({ ...DEFAULT_THEME, id: 'white' })!.tokens.canvas).toEqual([255, 255, 255]);
    expect(paletteOf({ ...DEFAULT_THEME, id: 'black' })!.tokens.canvas).toEqual([0, 0, 0]);
  });

  it('เลือกสีอะไรมาก็ยังอ่านออก รวมถึงสีปุ่มเดียวกับสีพื้น', () => {
    const steps = [0, 51, 102, 119, 128, 153, 204, 255];
    const colors: Rgb[] = steps.flatMap((r) => steps.flatMap((g) => steps.map((b): Rgb => [r, g, b])));
    const failed: string[] = [];
    for (const [index, background] of colors.entries()) {
      for (const accent of [background, colors[(index * 37) % colors.length], colors[(index * 91 + 5) % colors.length]]) {
        const score = weakest(buildPalette(background, accent));
        if (score < MIN_CONTRAST) failed.push(`${background} / ${accent} = ${score.toFixed(2)}`);
      }
    }
    expect(failed).toEqual([]);
  });

  it('รหัสสีที่ใช้ไม่ได้ไม่ทำให้พัง', () => {
    expect(parseHex('red')).toBeNull();
    expect(paletteOf({ id: 'custom', background: 'x', accent: '' })).not.toBeNull();
  });
});
