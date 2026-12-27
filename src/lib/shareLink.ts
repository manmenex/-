import { findBrokenRecord, repairLinks, type AppData } from '../store/export';
import type { Bill } from '../core/types';
import { remapSplit } from './remapBill';

/**
 * shareLink.ts — แชร์ทริปเป็นลิงก์อ่านอย่างเดียว
 *
 * ฝังข้อมูลทั้งก้อนไว้ใน URL เอง ไม่มี server ไม่มีล็อกอิน เพื่อนกดลิงก์แล้วเห็นเลย
 * ขั้นตอน: ย่อ id -> JSON -> deflate -> base64url
 */

export const SHARE_VERSION = 1;

/** ยาวเกินนี้แอปแชตบางตัวจะตัดลิงก์ ควรเตือนผู้ใช้ */
export const SHARE_LENGTH_WARNING = 12000;

/**
 * ย่อ id ให้สั้นก่อนบีบอัด เพราะ uuid ยาว 40 ตัวและซ้ำอยู่เต็มไฟล์
 *
 * ข้อควรระวังที่สำคัญมาก: การกระจายเศษสตางค์เรียงตาม memberId ที่ sort แล้ว
 * ถ้า remap แล้วลำดับเปลี่ยน เศษ 1 สตางค์จะไปตกที่คนละคนกับที่เจ้าของทริปเห็น
 * ยอดในลิงก์ที่แชร์ไปจะไม่ตรงกับในเครื่องตัวเอง
 * จึง map ตามลำดับที่ sort แล้ว และเติมศูนย์ให้ sort ได้ถูกต้อง (m00, m01, ...)
 */
function buildIdMap(ids: string[], prefix: string): Map<string, string> {
  const sorted = [...new Set(ids)].sort();
  const width = Math.max(2, String(Math.max(0, sorted.length - 1)).length);
  return new Map(sorted.map((id, index) => [id, `${prefix}${String(index).padStart(width, '0')}`]));
}

export function compactIds(data: AppData): AppData {
  return remapIds(data, '');
}

/**
 * ตั้ง id ใหม่ให้ข้อมูลจากลิงก์ก่อนเก็บลงเครื่อง
 *
 * ทุกลิงก์ใช้ id สั้นชุดเดียวกันหมด (t00, m00, b00) เก็บลิงก์ที่สองลงเครื่อง
 * จึงไปทับทริปจากลิงก์แรก แล้วบิลของสองทริปปนกัน
 * คำนำหน้าคิดจากตัวลิงก์เอง กดเก็บลิงก์เดิมซ้ำจึงได้ทริปเดิม ไม่งอกเป็นสองทริป
 * และลำดับตอน sort ยังเหมือนเดิม เศษสตางค์จึงไม่ย้ายคน
 */
export function adoptIds(data: AppData, token: string): AppData {
  return remapIds(data, `sh${hashText(payloadOf(token))}-`);
}

function hashText(text: string): string {
  let high = 0x811c9dc5;
  let low = 0x1b873593;
  for (let i = 0; i < text.length; i += 1) {
    high = Math.imul(high ^ text.charCodeAt(i), 0x01000193) >>> 0;
    low = Math.imul(low ^ text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return high.toString(36) + low.toString(36);
}

function remapIds(data: AppData, prefix: string): AppData {
  const memberMap = buildIdMap(data.members.map((entry) => entry.id), `${prefix}m`);
  const billMap = buildIdMap(data.bills.map((entry) => entry.id), `${prefix}b`);
  const tripMap = buildIdMap(data.trips.map((entry) => entry.id), `${prefix}t`);

  const member = (id: string) => memberMap.get(id) ?? id;
  const trip = (id: string) => tripMap.get(id) ?? id;

  let itemCounter = 0;

  return {
    trips: data.trips.map((entry) => ({
      ...entry,
      id: trip(entry.id),
      memberIds: entry.memberIds.map(member),
    })),
    members: data.members.map((entry) => ({
      ...entry,
      id: member(entry.id),
      tripId: trip(entry.tripId),
    })),
    bills: data.bills.map((entry): Bill => ({
      ...entry,
      id: billMap.get(entry.id) ?? entry.id,
      tripId: trip(entry.tripId),
      items: entry.items.map((item) => ({
        ...item,
        id: `${prefix}i${itemCounter++}`,
        split: remapSplit(item.split, member),
      })),
      payers: entry.payers.map((payer) => ({ ...payer, memberId: member(payer.memberId) })),
      roundingTargetId: entry.roundingTargetId ? member(entry.roundingTargetId) : undefined,
      treatedBy: entry.treatedBy ? member(entry.treatedBy) : undefined,
      // รูปอยู่ใน IndexedDB ของเครื่องต้นทาง ส่งผ่านลิงก์ไม่ได้ ตัด id ทิ้งไปเลย
      // ไม่งั้นปลายทางจะเห็นช่องรูปว่างๆ ที่กดแล้วไม่มีอะไร
      photoIds: undefined,
    })),
    settlements: data.settlements.map((entry, index) => ({
      ...entry,
      id: `${prefix}s${index}`,
      tripId: trip(entry.tripId),
      fromMemberId: member(entry.fromMemberId),
      toMemberId: member(entry.toMemberId),
      slipPhotoId: undefined,
    })),
    waivers: data.waivers.map((entry, index) => ({
      ...entry,
      id: `${prefix}w${index}`,
      tripId: trip(entry.tripId),
      fromMemberId: member(entry.fromMemberId),
      toMemberId: member(entry.toMemberId),
    })),
  };
}

// ── บีบอัด / คลาย ────────────────────────────────────────────────────────

async function through(bytes: Uint8Array, stream: TransformStream): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const response = new Response(source.pipeThrough(stream));
  return new Uint8Array(await response.arrayBuffer());
}

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  // ทยอยทีละก้อน ส่งทั้งอาเรย์เข้า fromCharCode ทีเดียวจะ stack overflow เมื่อข้อมูลใหญ่
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string): Uint8Array => {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

export async function encodeShare(data: AppData): Promise<string> {
  const json = JSON.stringify({ v: SHARE_VERSION, d: compactIds(data) });
  const packed = await through(
    new TextEncoder().encode(json),
    new CompressionStream('deflate-raw'),
  );
  return seal(toBase64Url(packed));
}

/**
 * หน้าลิงก์มีความยาวกับรหัสตรวจของเนื้อหา: "2.<ยาว>.<รหัส>.<เนื้อหา>"
 *
 * วางไว้หน้าสุดเพราะแอปแชตตัดที่ท้าย จะได้ยังรู้ว่าเดิมยาวเท่าไหร่
 * จับลิงก์ที่ขาดหรือเพี้ยนระหว่างส่งได้ แต่ไม่ใช่ลายเซ็น คนตั้งใจปลอมยังทำได้
 */
function seal(payload: string): string {
  return `2.${payload.length.toString(36)}.${hashText(payload)}.${payload}`;
}

const SEALED = /^2\.([0-9a-z]+)\.([0-9a-z]+)\.(.*)$/s;

export type LinkCheck = 'ok' | 'truncated' | 'damaged';

/** ลิงก์นี้มาครบไหม ลิงก์แบบเก่าไม่มีรหัสตรวจ ถือว่าครบไว้ก่อน */
export function checkLink(token: string): LinkCheck {
  const sealed = SEALED.exec(token);
  if (!sealed) return /^2(\.|$)/.test(token) ? 'truncated' : 'ok';
  const length = parseInt(sealed[1], 36);
  if (sealed[3].length < length) return 'truncated';
  return hashText(sealed[3].slice(0, length)) === sealed[2] ? 'ok' : 'damaged';
}

/** เนื้อหาล้วนๆ ตัดหัว และตัดของที่แอปแชตแถมต่อท้าย เช่นจุดหรือวงเล็บปิด */
function payloadOf(token: string): string {
  const sealed = SEALED.exec(token);
  return sealed ? sealed[3].slice(0, parseInt(sealed[1], 36)) : token;
}

export async function decodeShare(token: string): Promise<AppData | null> {
  if (checkLink(token) !== 'ok') return null;
  try {
    const raw = await through(fromBase64Url(payloadOf(token)), new DecompressionStream('deflate-raw'));
    const parsed = JSON.parse(new TextDecoder().decode(raw));
    if (parsed?.v !== SHARE_VERSION) return null;
    const data = parsed.d as AppData;
    for (const key of ['trips', 'members', 'bills', 'settlements', 'waivers'] as const) {
      if (!Array.isArray(data?.[key])) return null;
    }
    return findBrokenRecord(data as unknown as Record<string, unknown[]>) ? null : repairLinks(data).data;
  } catch {
    return null;
  }
}

/** ลิงก์เต็มที่เอาไปวางในแชตได้เลย */
export function shareUrl(token: string, origin = window.location.href): string {
  const base = origin.split('#')[0];
  return `${base}#/share/${token}`;
}
