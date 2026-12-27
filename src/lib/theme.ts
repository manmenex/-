/**
 * theme.ts — ชุดสีของแอป
 *
 * ทุกหน้าใช้สีผ่าน CSS variable ใน styles.css อยู่แล้ว เปลี่ยนธีมจึงแค่ทับค่าที่ราก
 * แบบสำเร็จกำหนดแค่สีหลักไม่กี่ตัว ที่เหลือคิดให้ด้วยกฎเดียวกับแบบกำหนดเอง
 * กฎนั้นรับประกันว่าตัวหนังสือทุกชนิดอ่านออกบนทุกพื้นผิว ไม่ว่าจะเลือกสีอะไรมา
 */

export type Rgb = readonly [number, number, number];

export type ThemeId = 'auto' | 'white' | 'black' | 'night' | 'cream' | 'custom';

export interface ThemeChoice {
  id: ThemeId;
  /** ใช้เฉพาะแบบกำหนดเอง เก็บไว้ตลอด สลับไปลองธีมอื่นแล้วกลับมาสียังอยู่ */
  background: string;
  accent: string;
}

export const DEFAULT_THEME: ThemeChoice = { id: 'auto', background: '#EAF1FB', accent: '#2456C7' };

/** ตัวหนังสือปกติต้องต่างจากพื้นอย่างน้อยเท่านี้ (WCAG AA) */
export const MIN_CONTRAST = 4.5;

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

export function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export const toHex = (color: Rgb) =>
  `#${color.map((part) => part.toString(16).padStart(2, '0')).join('')}`;

function luminance(color: Rgb): number {
  const [r, g, b] = color.map((part) => {
    const value = part / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const mix = (from: Rgb, to: Rgb, amount: number): Rgb =>
  from.map((part, index) => Math.round(part + (to[index] - part) * amount)) as unknown as Rgb;

const worst = (color: Rgb, surfaces: Rgb[]) =>
  Math.min(...surfaces.map((surface) => contrast(color, surface)));

/** ขยับสีเข้าหาดำหรือขาวทีละนิด จนอ่านออกบนทุกพื้นผิว */
function readable(color: Rgb, surfaces: Rgb[], extreme: Rgb, minimum = MIN_CONTRAST): Rgb {
  for (let amount = 0; amount < 1; amount += 0.04) {
    const next = mix(color, extreme, amount);
    if (worst(next, surfaces) >= minimum) return next;
  }
  return extreme;
}

export interface Palette {
  dark: boolean;
  tokens: Record<string, Rgb>;
}

/** คิดสีทั้งชุดจากสีพื้นกับสีเน้น */
export function buildPalette(background: Rgb, accentWanted: Rgb): Palette {
  const dark = contrast(background, WHITE) > contrast(background, BLACK);
  const extreme = dark ? WHITE : BLACK;
  /**
   * พื้นการ์ดต้องต่างจากพื้นหน้า แต่ห้ามขยับเข้าหาสีตัวหนังสือถ้าพื้นเป็นสีกลางๆ
   * สีกลางๆ มีที่เหลือให้ตัวหนังสือน้อยมาก (ดำหรือขาวก็ได้แค่ราว 4.6)
   * เฉพาะพื้นที่มืดเกือบดำเท่านั้นที่ต้องยกให้สว่างขึ้น เพราะมืดกว่านั้นมองไม่เห็น
   */
  const lift = dark && contrast(background, WHITE) > 12;
  const toward = lift ? WHITE : dark ? BLACK : WHITE;
  const paper = mix(background, toward, lift ? 0.07 : dark ? 0.18 : 0.75);
  // พื้นขาวล้วนไม่มีอะไรสว่างกว่าให้ขยับไป ช่องกรอกจึงต้องเข้มลงแทน
  const sunkFromInk = lift || (!dark && contrast(background, BLACK) > 15);
  const sunk = sunkFromInk ? mix(paper, extreme, lift ? 0.07 : 0.05) : mix(background, toward, 0.35);

  const soften = (tint: Rgb): Rgb => {
    const soft = mix(paper, tint, dark ? 0.2 : 0.12);
    return contrast(soft, extreme) >= MIN_CONTRAST + 0.3 ? soft : paper;
  };
  const owedBase: Rgb = dark ? [253, 170, 112] : [172, 62, 12];
  const settledBase: Rgb = dark ? [124, 226, 160] : [21, 113, 61];
  const accentSoft = soften(accentWanted);
  const owedSoft = soften(owedBase);
  const surfaces = [background, paper, sunk, accentSoft, owedSoft];

  const inkTint = mix(extreme, background, 0.08);
  const accent = readable(accentWanted, surfaces, extreme);
  const onAccent = contrast(accent, WHITE) >= contrast(accent, BLACK) ? WHITE : BLACK;
  // ปุ่มตอนกดต้องยังอ่านตัวหนังสือบนปุ่มออก จึงขยับหนีสีตัวหนังสือบนปุ่ม
  const accentStrong = mix(accent, onAccent === WHITE ? BLACK : WHITE, 0.25);

  return {
    dark,
    tokens: {
      canvas: background,
      paper,
      'paper-sunk': sunk,
      ink: readable(inkTint, surfaces, extreme, 7),
      'ink-soft': readable(mix(extreme, background, 0.36), surfaces, extreme, 5.5),
      'ink-faint': readable(mix(extreme, background, 0.46), surfaces, extreme),
      rule: mix(paper, extreme, dark ? 0.16 : 0.12),
      accent,
      'accent-strong': accentStrong,
      'accent-soft': accentSoft,
      'on-accent': onAccent,
      owed: readable(owedBase, surfaces, extreme),
      'owed-soft': owedSoft,
      settled: readable(settledBase, surfaces, extreme),
    },
  };
}

const PRESETS: Record<Exclude<ThemeId, 'auto' | 'custom'>, { background: string; accent: string }> = {
  white: { background: '#FFFFFF', accent: '#0B6B4F' },
  black: { background: '#000000', accent: '#54D6A6' },
  night: { background: '#0E1629', accent: '#8AB4FF' },
  cream: { background: '#F7EFDF', accent: '#8A4B14' },
};

export const THEME_NAMES: Record<ThemeId, string> = {
  auto: 'ตามเครื่อง',
  white: 'ขาว',
  black: 'ดำ',
  night: 'กลางคืน',
  cream: 'ครีม',
  custom: 'กำหนดเอง',
};

export const THEME_ORDER = Object.keys(THEME_NAMES) as ThemeId[];

/** คืน null สำหรับ "ตามเครื่อง" ให้ใช้ค่าใน styles.css ตามเดิม */
export function paletteOf(choice: ThemeChoice): Palette | null {
  if (choice.id === 'auto') return null;
  const source = choice.id === 'custom' ? choice : PRESETS[choice.id];
  const background = parseHex(source.background) ?? parseHex(DEFAULT_THEME.background)!;
  const accent = parseHex(source.accent) ?? parseHex(DEFAULT_THEME.accent)!;
  return buildPalette(background, accent);
}

const STORE_KEY = 'theme';

/** อ่านค่าที่เก็บไว้ ค่าเสียหรืออ่านไม่ได้ให้กลับไปตามเครื่อง ห้ามทำให้แอปเปิดไม่ขึ้น */
export function readTheme(): ThemeChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Partial<ThemeChoice> | null;
    if (!saved || !THEME_ORDER.includes(saved.id as ThemeId)) return DEFAULT_THEME;
    return {
      id: saved.id as ThemeId,
      background: parseHex(String(saved.background)) ? String(saved.background) : DEFAULT_THEME.background,
      accent: parseHex(String(saved.accent)) ? String(saved.accent) : DEFAULT_THEME.accent,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

/** ใช้ธีมทันที และจำไว้ให้ index.html ทาสีได้ก่อนโค้ดแอปโหลดเสร็จ */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  const palette = paletteOf(choice);
  const css = palette
    ? [
        `color-scheme:${palette.dark ? 'dark' : 'light'}`,
        '--card-edge:1',
        ...Object.entries(palette.tokens).map(([name, color]) => `--${name}:${color.join(' ')}`),
      ].join(';')
    : '';
  // --keyboard-inset อยู่บนรากเหมือนกัน เก็บไว้ ไม่งั้นแถบปุ่มจะจมใต้แป้นพิมพ์
  const inset = root.style.getPropertyValue('--keyboard-inset');
  root.style.cssText = css;
  if (inset) root.style.setProperty('--keyboard-inset', inset);

  const bar = palette ? toHex(palette.tokens.canvas) : '';
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.dataset.auto ??= meta.content;
    meta.content = bar || meta.dataset.auto;
  }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(choice));
    localStorage.setItem('theme-css', css);
  } catch {
    // โหมดส่วนตัวบางเครื่องเขียนไม่ได้ ธีมยังใช้ได้จนกว่าจะปิดแอป
  }
}
