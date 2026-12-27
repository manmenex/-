import type { GrayImage } from './binarize';

/**
 * enhance.ts — ปรับรูปถ่ายใบเสร็จให้ตัวอ่านแกะออก แม้ถ่ายในที่มืดหรือมีเงาพาด
 *
 * ไม่ใช่แค่เพิ่มความสว่างทั้งรูป เพราะฝั่งที่สว่างอยู่แล้วจะขาวจนตัวหนังสือหาย
 * วิธีที่ใช้คือประเมินว่า "กระดาษตรงนี้ควรสว่างแค่ไหน" ทีละบริเวณ แล้วหารออก
 * เหลือแต่ความต่างระหว่างหมึกกับกระดาษ มุมมืดกับมุมสว่างจึงออกมาเท่ากัน
 *
 * ยังเป็นภาพเทา ไม่ตัดขาวดำ ขอบตัวอักษรที่ไล่เฉดช่วยให้ตัวอ่านแยกตัวไทยได้ดีกว่า
 */

/** แบ่งด้านยาวเป็นกี่ช่องตอนวัดแสงของกระดาษ */
const GRID = 48;
/** ช่องหนึ่งมีหมึกปนอยู่ กระดาษคือส่วนที่สว่างกว่า จึงใช้ค่าที่ตำแหน่งนี้แทนค่าเฉลี่ย */
const PAPER_PERCENTILE = 0.8;
/** หมึกต้องเข้มถึงตรงนี้ (เทียบกระดาษ = 1) จึงนับว่าดำสนิท */
const PAPER_LEVEL = 245;

export interface LightReading {
  /** ความสว่างของกระดาษส่วนใหญ่ 0-255 */
  paper: number;
  /** ส่วนที่มืดสุดของกระดาษเทียบกับส่วนที่สว่างสุด 0-1 ต่ำ = มีเงาพาด */
  evenness: number;
  /** ความคมของเส้น 0 ขึ้นไป ต่ำ = เบลอ ไม่ขึ้นกับว่ารูปมืดหรือสว่าง */
  sharpness: number;
  /** ความแรงของจุดรบกวน เทียบกับความสว่างของกระดาษ */
  noise: number;
}

function percentile(values: number[], at: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))];
}

interface PaperMap {
  columns: number;
  rows: number;
  cell: number;
  values: Float32Array;
}

/** ความสว่างของกระดาษในแต่ละช่อง เกลี่ยให้เรียบแล้ว */
function paperMap({ data, width, height }: GrayImage): PaperMap {
  const cell = Math.max(8, Math.ceil(Math.max(width, height) / GRID));
  const columns = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const raw = new Float32Array(columns * rows);
  const histogram = new Uint32Array(256);

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      histogram.fill(0);
      let count = 0;
      const bottom = Math.min(height, (row + 1) * cell);
      const right = Math.min(width, (column + 1) * cell);
      for (let y = row * cell; y < bottom; y += 2) {
        for (let x = column * cell; x < right; x += 2) {
          histogram[data[y * width + x]] += 1;
          count += 1;
        }
      }
      let seen = 0;
      let level = 0;
      while (level < 255 && seen + histogram[level] < count * PAPER_PERCENTILE) {
        seen += histogram[level];
        level += 1;
      }
      raw[row * columns + column] = level;
    }
  }

  // เกลี่ยกับช่องข้างๆ ไม่งั้นรอยต่อระหว่างช่องจะกลายเป็นเส้นให้ตัวอ่านหลง
  const values = new Float32Array(raw.length);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      let total = 0;
      let count = 0;
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y += 1) {
        for (let x = Math.max(0, column - 1); x <= Math.min(columns - 1, column + 1); x += 1) {
          total += raw[y * columns + x];
          count += 1;
        }
      }
      values[row * columns + column] = total / count;
    }
  }
  return { columns, rows, cell, values };
}

/** วัดแสง ความคม และจุดรบกวนของรูป ใช้ทั้งเลือกวิธีเตรียมรูปและเตือนตอนถ่าย */
export function readLight(image: GrayImage): LightReading {
  const { data, width, height } = image;
  if (width < 3 || height < 3) return { paper: 0, evenness: 1, sharpness: 0, noise: 0 };

  const cells = [...paperMap(image).values];
  const paper = percentile(cells, 0.75);
  // เอาเฉพาะช่องที่น่าจะเป็นกระดาษ โต๊ะสีเข้มรอบใบเสร็จไม่ใช่เงา
  const onPaper = cells.filter((value) => value > paper * 0.3);
  const evenness = percentile(onPaper, 0.05) / Math.max(1, percentile(onPaper, 0.95));

  let edges = 0;
  let rough = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const at = y * width + x;
      const cross = data[at - 1] + data[at + 1] + data[at - width] + data[at + width];
      const corners =
        data[at - width - 1] + data[at - width + 1] + data[at + width - 1] + data[at + width + 1];
      const lap = cross - 4 * data[at];
      edges += lap * lap;
      // ตัวกรองนี้ไม่ตอบสนองต่อเส้นตรง จึงเห็นแต่จุดรบกวน (Immerkaer 1996)
      rough += Math.abs(corners - 2 * cross + 4 * data[at]);
      count += 1;
    }
  }
  const scale = Math.max(8, paper);
  return {
    paper,
    evenness,
    sharpness: Math.sqrt(edges / count) / scale,
    noise: (Math.sqrt(Math.PI / 2) * rough) / (6 * count) / scale,
  };
}

/** มืดหรือมีเงาจนตัวอ่านทำงานกับรูปดิบได้ไม่ดี */
export function needsEnhance(light: LightReading): boolean {
  return light.paper < 130 || light.evenness < 0.55 || light.noise > NOISY;
}

/** จุดรบกวนแรงกว่านี้ต้องเกลี่ยก่อน ไม่งั้นเร่งแสงแล้วเม็ดจะกลายเป็นจุดวรรณยุกต์ */
const NOISY = 0.035;

/** เกลี่ยจุดรบกวนด้วยหน้าต่าง 3x3 ถ่วงกลาง แคบพอที่เส้นตัวอักษรยังอยู่ */
function smooth({ data, width, height }: GrayImage): GrayImage {
  const middle = new Float32Array(data.length);
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      const left = x > 0 ? data[at - 1] : data[at];
      const right = x < width - 1 ? data[at + 1] : data[at];
      middle[at] = (left + 2 * data[at] + right) / 4;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      const above = y > 0 ? middle[at - width] : middle[at];
      const below = y < height - 1 ? middle[at + width] : middle[at];
      out[at] = (above + 2 * middle[at] + below) / 4;
    }
  }
  return { data: out, width, height };
}

/** ทำให้กระดาษขาวเท่ากันทั้งใบ แล้วยืดหมึกให้เข้ม */
export function flattenLight(input: GrayImage, light = readLight(input)): GrayImage {
  let image = input;
  // ยิ่งเม็ดเยอะยิ่งต้องเกลี่ยหลายรอบ แต่เกินนี้เส้นบางๆ ของวรรณยุกต์จะหายไปด้วย
  const passes = Math.min(4, Math.floor(light.noise / NOISY));
  for (let pass = 0; pass < passes; pass += 1) image = smooth(image);
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(data.length);
  if (data.length === 0) return { data: out, width, height };

  const { columns, rows, cell, values } = paperMap(image);
  const ratios = new Uint32Array(256);
  for (let y = 0; y < height; y += 1) {
    const gy = Math.min(rows - 1, Math.max(0, (y + 0.5) / cell - 0.5));
    const top = Math.floor(gy);
    const bottom = Math.min(rows - 1, top + 1);
    const fy = gy - top;
    for (let x = 0; x < width; x += 1) {
      const gx = Math.min(columns - 1, Math.max(0, (x + 0.5) / cell - 0.5));
      const left = Math.floor(gx);
      const right = Math.min(columns - 1, left + 1);
      const fx = gx - left;
      const paper =
        (values[top * columns + left] * (1 - fx) + values[top * columns + right] * fx) * (1 - fy) +
        (values[bottom * columns + left] * (1 - fx) + values[bottom * columns + right] * fx) * fy;
      const level = Math.min(255, (data[y * width + x] / Math.max(1, paper)) * PAPER_LEVEL);
      out[y * width + x] = level;
      ratios[out[y * width + x]] += 1;
    }
  }

  // หมึกในที่มืดมักเหลือความต่างนิดเดียว ยืดให้ส่วนที่เข้มสุดลงไปเกือบดำ
  let seen = 0;
  let ink = 0;
  while (ink < 160 && seen + ratios[ink] < data.length * 0.01) {
    seen += ratios[ink];
    ink += 1;
  }
  /**
   * เม็ดจุดบนพื้นกระดาษต้องหายไปเป็นขาว ไม่งั้นตัวอ่านเห็นเป็นจุดเต็มใบ
   * หมึกกินพื้นที่ไม่ถึงหนึ่งในห้าของใบเสร็จ ที่เหลือคือกระดาษกับเม็ด
   * รูปที่สะอาดค่านี้อยู่ชิดขาวอยู่แล้ว จึงไม่กระทบ
   */
  let white = ink;
  while (white < PAPER_LEVEL && seen + ratios[white] < data.length * 0.2) {
    seen += ratios[white];
    white += 1;
  }
  white = Math.max(PAPER_LEVEL * 0.7, white);
  const stretch = 255 / Math.max(40, white - ink);
  for (let index = 0; index < out.length; index += 1) out[index] = (out[index] - ink) * stretch;
  return { data: out, width, height };
}

/** เอียงเกินนี้ถือว่าตั้งใจถ่ายแบบนั้น หรือหามุมผิด */
const MAX_TILT = 8;
const TILT_STEP = 0.5;

/**
 * หามุมที่ใบเสร็จเอียงอยู่ เป็นองศา บวก = เอียงลงทางขวา
 *
 * ลองหมุนทีละครึ่งองศา แล้วบวกหมึกตามแนวนอน มุมที่ถูกต้องบรรทัดจะแยกจากช่องไฟ
 * ชัดที่สุด ผลบวกจึงแกว่งแรงที่สุด ชื่อกับราคาที่อยู่คนละฝั่งของใบต้องการมุมนี้มาก
 * เอียงแค่ 3 องศาบนใบกว้าง 1,000 จุด ราคาจะเลื่อนไป 52 จุด คือตกไปอีกบรรทัด
 */
export function findTilt(image: GrayImage): number {
  const { data, width, height } = image;
  if (width < 40 || height < 40) return 0;

  // ขอบกระดาษกับโต๊ะเป็นเส้นยาวที่ดึงมุมให้เพี้ยน ใช้แต่ความต่างแนวตั้งแรงๆ ข้างใน
  const inset = 0.06;
  const edgesAt: { x: number; y: number }[] = [];
  for (let y = Math.floor(height * inset); y < height * (1 - inset) - 1; y += 1) {
    for (let x = Math.floor(width * inset); x < width * (1 - inset); x += 2) {
      const weight = data[(y + 1) * width + x] - data[y * width + x];
      if (weight > 40) edgesAt.push({ x, y });
    }
  }
  if (edgesAt.length < 80) return 0;

  const bins = new Float32Array(height * 2);
  const scoreOf = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    bins.fill(0);
    for (const point of edgesAt) {
      bins[Math.round(point.y - (point.x - width / 2) * slope + height / 2)] += 1;
    }
    let total = 0;
    for (const value of bins) total += value * value;
    return total;
  };

  let best = 0;
  const flat = scoreOf(0);
  let top = flat;
  for (let degrees = -MAX_TILT; degrees <= MAX_TILT; degrees += TILT_STEP) {
    const score = scoreOf(degrees);
    if (score > top) {
      top = score;
      best = degrees;
    }
  }
  // ต้องชนะแบบชัดเจน ไม่งั้นปล่อยไว้ตามเดิม หมุนผิดเสียหายกว่าไม่หมุน
  return top > flat * 1.15 ? best : 0;
}
