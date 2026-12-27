import { toGray, type GrayImage } from './binarize';
import { readLight, type LightReading } from './enhance';
import { FrameStack, findShift } from './frameStack';

/**
 * camera.ts — กล้องในแอป สำหรับถ่ายบิลโดยเฉพาะ
 *
 * กล้องของเครื่องถ่ายรูปสวย แต่ไม่รู้ว่าเรากำลังจะเอาไปอ่านตัวหนังสือ
 * ตัวนี้บอกได้ตั้งแต่ก่อนกดว่ามืดไป สั่นไป หรือมีเงา และรวมหลายเฟรมให้เมื่อแสงน้อย
 */

/** ย่อมาวัดแสงสดๆ ต้องเร็วพอจะทำหลายครั้งต่อวินาที */
const PROBE_EDGE = 360;
/** ด้านยาวสุดของรูปที่ถ่าย มากกว่านี้มือถือรุ่นเล็กหน่วยความจำไม่พอตอนรวมเฟรม */
const CAPTURE_EDGE = 2400;
const DARK_FRAMES = 8;
/** มืดจนแทบไม่เห็นกระดาษ ยอมให้ถือนิ่งนานขึ้นอีกนิด ดีกว่าได้รูปที่อ่านไม่ออก */
const VERY_DARK_FRAMES = 16;
const VERY_DARK_PAPER = 40;
const BRIGHT_FRAMES = 3;

export type ShotHint = 'dark' | 'blurry' | 'shadow' | 'ready';

export const canUseCamera = (): boolean =>
  typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

export async function openCamera(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  });
}

export function closeCamera(stream: MediaStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

/** ไฟฉายมีเฉพาะบางเครื่อง และ TypeScript ยังไม่รู้จัก */
type TorchTrack = MediaTrackCapabilities & { torch?: boolean };

export function hasTorch(stream: MediaStream): boolean {
  const track = stream.getVideoTracks()[0];
  return Boolean((track?.getCapabilities?.() as TorchTrack | undefined)?.torch);
}

export async function setTorch(stream: MediaStream, on: boolean): Promise<void> {
  await stream
    .getVideoTracks()[0]
    ?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
}

/** แปลงผลวัดแสงเป็นคำแนะนำเดียว เอาเรื่องที่ทำให้อ่านไม่ออกมากที่สุดก่อน */
export function hintFor(light: LightReading): ShotHint {
  if (light.paper < 70) return 'dark';
  // จุดรบกวนดูเหมือนขอบคม ต้องหักออกก่อน ไม่งั้นรูปมืดๆ จะได้คะแนนคมเสมอ
  if (light.sharpness - light.noise * 4 < 0.05) return 'blurry';
  if (light.evenness < 0.4) return 'shadow';
  return 'ready';
}

interface Grabber {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
}

function grabber(width: number, height: number): Grabber {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('เครื่องนี้วาดรูปลง canvas ไม่ได้');
  return { canvas, context };
}

function sizeOf(video: HTMLVideoElement, edge: number): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(video.videoWidth, video.videoHeight));
  return {
    width: Math.round(video.videoWidth * scale),
    height: Math.round(video.videoHeight * scale),
  };
}

function grayOf(context: CanvasRenderingContext2D, width: number, height: number): GrayImage {
  return toGray(context.getImageData(0, 0, width, height).data, width, height);
}

/** วัดแสงจากภาพสด คืน null ถ้ากล้องยังไม่พร้อม */
export function probeVideo(video: HTMLVideoElement): LightReading | null {
  if (!video.videoWidth) return null;
  const { width, height } = sizeOf(video, PROBE_EDGE);
  const { context } = grabber(width, height);
  context.drawImage(video, 0, 0, width, height);
  return readLight(grayOf(context, width, height));
}

/** รอเฟรมใหม่จริงๆ ไม่งั้นจะได้เฟรมเดิมซ้ำ เฉลี่ยกี่ครั้งก็ไม่ช่วย */
function nextFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, 200);
    video.requestVideoFrameCallback?.(() => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * ถ่ายหนึ่งใบ
 * แสงพอ เลือกเฟรมที่คมที่สุดจากไม่กี่เฟรม แสงน้อย รวมหลายเฟรมให้จุดรบกวนหายไป
 */
export async function captureShot(
  video: HTMLVideoElement,
  onProgress?: (done: number, total: number) => void,
): Promise<Blob> {
  const light = probeVideo(video);
  if (!light) throw new Error('กล้องยังไม่พร้อม');
  const { width, height } = sizeOf(video, CAPTURE_EDGE);
  const full = grabber(width, height);
  const small = sizeOf(video, PROBE_EDGE);
  const probe = grabber(small.width, small.height);
  const stacking = light.paper < 110 || light.noise > 0.03;
  const count = !stacking
    ? BRIGHT_FRAMES
    : light.paper < VERY_DARK_PAPER
      ? VERY_DARK_FRAMES
      : DARK_FRAMES;

  const grab = async () => {
    await nextFrame(video);
    full.context.drawImage(video, 0, 0, width, height);
    probe.context.drawImage(full.canvas, 0, 0, small.width, small.height);
    return grayOf(probe.context, small.width, small.height);
  };

  if (!stacking) {
    let best: ImageData | null = null;
    let sharpest = -1;
    for (let index = 0; index < count; index += 1) {
      const { sharpness } = readLight(await grab());
      if (sharpness > sharpest) {
        sharpest = sharpness;
        best = full.context.getImageData(0, 0, width, height);
      }
      onProgress?.(index + 1, count);
    }
    full.context.putImageData(best!, 0, 0);
  } else {
    const stack = new FrameStack(width, height);
    const ratio = width / small.width;
    const reach = Math.round(small.width * 0.05);
    let base: GrayImage | null = null;
    for (let index = 0; index < count; index += 1) {
      const gray = await grab();
      base ??= gray;
      const shift = index === 0 ? { x: 0, y: 0 } : findShift(base, gray, reach);
      const coarse = { x: Math.round(shift.x * ratio), y: Math.round(shift.y * ratio) };
      const pixels = full.context.getImageData(0, 0, width, height).data;
      stack.add(pixels, stack.frames === 0 ? coarse : stack.refine(pixels, coarse, Math.ceil(ratio)));
      onProgress?.(index + 1, count);
    }
    const merged = full.context.createImageData(width, height);
    merged.data.set(stack.finish());
    full.context.putImageData(merged, 0, 0);
  }

  return new Promise((resolve, reject) =>
    full.canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('บันทึกรูปไม่สำเร็จ'))),
      'image/jpeg',
      0.92,
    ),
  );
}
