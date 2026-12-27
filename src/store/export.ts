import type { Bill, Member, Settlement, Split, Trip, Waiver } from '../core/types';

/**
 * export.ts — backup / ย้ายเครื่อง ด้วยไฟล์ JSON
 * ต้อง export แล้ว import กลับได้เหมือนเดิมทุกตัวอักษร
 */

export const EXPORT_VERSION = 1;

export interface AppData {
  trips: Trip[];
  members: Member[];
  bills: Bill[];
  settlements: Settlement[];
  waivers: Waiver[];
}

/**
 * รูปบิล/สลิป ในรูป data URL คีย์เป็น photo id เดียวกับที่บิลอ้างถึง
 *
 * ยัดมาในไฟล์สำรองด้วย เพราะ "ไฟล์สำรอง" ที่กู้ข้อมูลกลับมาได้ไม่ครบไม่ใช่ไฟล์สำรอง
 * ฟิลด์นี้ไม่บังคับ ไฟล์เก่าที่ยังไม่มีรูปจึงอ่านได้ตามปกติ
 */
export type PhotoBundle = Record<string, string>;

export interface ExportFile extends AppData {
  version: number;
  exportedAt: string;
  photos?: PhotoBundle;
}

export function serialize(
  data: AppData,
  exportedAt = new Date().toISOString(),
  photos?: PhotoBundle,
): string {
  const payload: ExportFile = {
    version: EXPORT_VERSION,
    exportedAt,
    trips: data.trips,
    members: data.members,
    bills: data.bills,
    settlements: data.settlements,
    waivers: data.waivers,
    ...(photos && Object.keys(photos).length > 0 ? { photos } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

/** id ของรูปทุกใบที่ข้อมูลชุดนี้อ้างถึง */
export function photoIdsOf(data: AppData): Set<string> {
  const ids = new Set<string>();
  for (const bill of data.bills) {
    for (const id of bill.photoIds ?? []) ids.add(id);
  }
  for (const settlement of data.settlements) {
    if (settlement.slipPhotoId) ids.add(settlement.slipPhotoId);
  }
  return ids;
}

export interface ParseResult {
  data?: AppData;
  photos?: PhotoBundle;
  error?: string;
}

const isArray = (value: unknown): value is unknown[] => Array.isArray(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !isArray(value);

const isAdjustment = (value: unknown) =>
  isRecord(value) &&
  ['none', 'percent', 'amount'].includes(String(value.mode)) &&
  Number.isFinite(value.value);

const isNumberMap = (value: unknown) =>
  isRecord(value) && Object.values(value).every((entry) => Number.isFinite(entry));

const isAmount = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

/** อัตราที่ยังกรอกไม่ครบเป็น 0 ได้ แต่ห้ามติดลบหรือเป็นทศนิยม */
const isRate = (value: unknown) => isRecord(value) && isAmount(value.from) && isAmount(value.to);

function isSplit(value: unknown): boolean {
  if (!isRecord(value)) return false;
  switch (value.mode) {
    case 'personal':
      return typeof value.memberId === 'string';
    case 'equal':
      return isArray(value.memberIds) && value.memberIds.every((id) => typeof id === 'string');
    case 'byUnit':
      return isNumberMap(value.units);
    case 'byRatio':
      return isNumberMap(value.ratios);
    case 'excluded':
      return true;
    default:
      return false;
  }
}

/**
 * ไฟล์ที่โครงสร้างขาด ถ้าปล่อยเข้าไปหน้าทริปจะเปิดไม่ขึ้นเลย
 * แล้วลบทริปนั้นทิ้งก็ไม่ได้ เพราะปุ่มลบอยู่ข้างใน จึงต้องกันตั้งแต่ตรงนี้
 */
export function findBrokenRecord(file: Record<string, unknown[]>): string | null {
  for (const key of ['trips', 'members', 'bills', 'settlements', 'waivers']) {
    if (!file[key].every((entry) => isRecord(entry) && typeof entry.id === 'string')) {
      return `ไฟล์นี้มีข้อมูลเสียในส่วน "${key}"`;
    }
  }
  for (const trip of file.trips as Record<string, unknown>[]) {
    const rates = isRecord(trip.rates) ? Object.values(trip.rates) : [];
    if (!rates.every(isRate)) return `ทริป "${trip.name ?? '-'}" มีอัตราแลกเปลี่ยนที่ใช้ไม่ได้`;
    if (typeof trip.name !== 'string') return 'มีทริปที่ไม่มีชื่อ';
    if (!isArray(trip.memberIds)) return `ทริป "${trip.name ?? '-'}" ไม่มีรายชื่อสมาชิก`;
  }
  for (const member of file.members as Record<string, unknown>[]) {
    if (typeof member.name !== 'string') return 'มีสมาชิกที่ไม่มีชื่อ';
  }
  for (const bill of file.bills as Record<string, unknown>[]) {
    const items = bill.items;
    const payers = bill.payers;
    const ok =
      typeof bill.title === 'string' &&
      typeof bill.date === 'string' &&
      isArray(items) &&
      items.every(
        (item) => isRecord(item) && typeof item.name === 'string' &&
          isAmount(item.unitPrice) &&
          Number.isSafeInteger(item.quantity) &&
          Number(item.quantity) >= 1 &&
          isSplit(item.split),
      ) &&
      isArray(payers) &&
      payers.every(
        (payer) => isRecord(payer) && typeof payer.memberId === 'string' && isAmount(payer.amount),
      ) &&
      isAdjustment(bill.discount) &&
      isAdjustment(bill.serviceCharge) &&
      isAdjustment(bill.vat) &&
      isAmount(bill.statedTotal) &&
      (bill.exchangeRate === undefined || isRate(bill.exchangeRate));
    if (!ok) return `บิล "${bill.title ?? '-'}" มีข้อมูลไม่ครบหรือผิดรูปแบบ`;
  }
  for (const key of ['settlements', 'waivers']) {
    for (const entry of file[key] as Record<string, unknown>[]) {
      if (!isAmount(entry.amount) || entry.amount === 0) return 'มีรายการคืนเงินที่ยอดใช้ไม่ได้';
      if (typeof entry.fromMemberId !== 'string' || typeof entry.toMemberId !== 'string') {
        return 'มีรายการคืนเงินที่ไม่บอกว่าใครโอนให้ใคร';
      }
    }
  }
  return null;
}

export const UNKNOWN_MEMBER = 'ไม่ทราบชื่อ';
export const RECOVERED_TRIP = 'ทริปที่กู้จากไฟล์';

/**
 * ซ่อมข้อมูลที่ชี้ไปหาคนหรือทริปที่ไม่มีอยู่
 *
 * ยอดของคนที่ไม่มีในรายชื่อยังถูกนับ แต่ไม่มีหน้าไหนแสดงให้เห็น เงินเลยหายไปเฉยๆ
 * ไม่ปฏิเสธทั้งไฟล์ เพราะอาจเป็นไฟล์สำรองใบเดียวที่ผู้ใช้มี และไม่ตัดบิลทิ้ง
 * แต่เพิ่มคนชื่อ "ไม่ทราบชื่อ" ให้ยอดมีเจ้าของ แล้วบอกให้ไปแก้ชื่อเอง
 */
export function repairLinks(data: AppData): { data: AppData; added: number } {
  const trips = new Map(data.trips.map((trip) => [trip.id, trip]));
  const members = new Map(data.members.map((member) => [member.id, member]));
  const listed = new Map(data.trips.map((trip) => [trip.id, new Set(trip.memberIds)]));
  let added = 0;

  const need = (tripId: string, ids: (string | undefined)[]) => {
    if (!trips.has(tripId)) {
      trips.set(tripId, {
        id: tripId,
        name: RECOVERED_TRIP,
        createdAt: new Date(0).toISOString(),
        memberIds: [],
      });
      listed.set(tripId, new Set(data.members.filter((m) => m.tripId === tripId).map((m) => m.id)));
    }
    const list = listed.get(tripId)!;
    for (const id of ids) {
      if (id === undefined || id === null) continue;
      if (!members.has(id)) {
        members.set(id, { id, tripId, name: UNKNOWN_MEMBER, colorSeed: list.size });
        added += 1;
      }
      list.add(id);
    }
  };

  for (const bill of data.bills) {
    need(bill.tripId, [
      ...bill.payers.map((payer) => payer.memberId),
      ...bill.items.flatMap((item) => peopleIn(item.split)),
      bill.treatedBy,
      bill.roundingTargetId,
    ]);
  }
  for (const entry of [...data.settlements, ...data.waivers]) {
    need(entry.tripId, [entry.fromMemberId, entry.toMemberId]);
  }

  return {
    added,
    data: {
      ...data,
      members: [...members.values()].map((member) =>
        Number.isFinite(member.colorSeed) ? member : { ...member, colorSeed: 0 },
      ),
      // ชื่อในรายชื่อที่ไม่มีตัวคนและไม่มีบิลไหนอ้างถึง ไม่มีอะไรให้กู้ ตัดออกได้
      trips: [...trips.values()].map((trip) => ({
        ...trip,
        memberIds: [...listed.get(trip.id)!].filter((id) => members.has(id)),
      })),
    },
  };
}

function peopleIn(split: Split): string[] {
  switch (split.mode) {
    case 'personal':
      return [split.memberId];
    case 'equal':
      return split.memberIds;
    case 'byUnit':
      return Object.keys(split.units);
    case 'byRatio':
      return Object.keys(split.ratios);
    case 'excluded':
      return [];
  }
}

export function parse(json: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { error: 'ไฟล์นี้ไม่ใช่ JSON ที่อ่านได้ — ลองเลือกไฟล์ที่ export จากแอปนี้' };
  }

  if (typeof raw !== 'object' || raw === null) {
    return { error: 'โครงสร้างไฟล์ไม่ถูกต้อง' };
  }

  const file = raw as Partial<ExportFile>;
  if (typeof file.version !== 'number') {
    return { error: 'ไฟล์นี้ไม่มีเลขเวอร์ชัน — น่าจะไม่ได้ export จากแอปนี้' };
  }
  if (file.version > EXPORT_VERSION) {
    return {
      error: `ไฟล์นี้มาจากแอปเวอร์ชันใหม่กว่า (v${file.version}) — อัปเดตแอปก่อนแล้วลองใหม่`,
    };
  }

  for (const key of ['trips', 'members', 'bills', 'settlements', 'waivers'] as const) {
    if (!isArray(file[key])) {
      return { error: `ไฟล์นี้ขาดข้อมูลส่วน "${key}"` };
    }
  }

  const bills = file.bills as Bill[];
  for (const bill of bills) {
    if (!isRecord(bill) || (bill.items !== undefined && !isArray(bill.items))) continue;
    if (!Number.isInteger(bill.statedTotal)) {
      return { error: `บิล "${bill.title ?? '-'}" มียอดที่ไม่ใช่จำนวนเต็มสตางค์` };
    }
    for (const item of bill.items ?? []) {
      if (isRecord(item) && !Number.isInteger(item.unitPrice)) {
        return { error: `รายการ "${item.name ?? '-'}" มีราคาที่ไม่ใช่จำนวนเต็มสตางค์` };
      }
    }
  }

  const broken = findBrokenRecord(file as Record<string, unknown[]>);
  if (broken) return { error: broken };

  const photos =
    file.photos && typeof file.photos === 'object' && !isArray(file.photos)
      ? (file.photos as PhotoBundle)
      : undefined;

  return {
    data: {
      trips: file.trips as Trip[],
      members: file.members as Member[],
      bills,
      settlements: file.settlements as Settlement[],
      waivers: file.waivers as Waiver[],
    },
    photos,
  };
}

/**
 * รวมข้อมูลที่ import เข้ากับของเดิม
 *
 * id ซ้ำให้ของที่บันทึกทีหลังชนะ ไม่รู้เวลาทั้งคู่ถึงให้ไฟล์ที่นำเข้าทับ
 * ส่วนรายชื่อสมาชิกของทริปต้องรวมกัน ห้ามทับ ไม่งั้นนำไฟล์เก่าเข้า
 * คนที่เพิ่มมาทีหลังจะหายจากรายชื่อ ทั้งที่บิลที่เขาจ่ายยังนับอยู่
 */
export function mergeData(current: AppData, incoming: AppData): AppData {
  const mergeList = <T extends { id: string }>(a: T[], b: T[]): T[] => {
    const byId = new Map<string, T>();
    for (const entry of a) byId.set(entry.id, entry);
    for (const entry of b) byId.set(entry.id, entry);
    return [...byId.values()];
  };
  const older = new Map(current.trips.map((trip) => [trip.id, trip]));
  const trips = incoming.trips.map((trip) => {
    const before = older.get(trip.id);
    if (!before) return trip;
    return { ...trip, memberIds: [...new Set([...before.memberIds, ...trip.memberIds])] };
  });
  const saved = new Map(current.bills.map((bill) => [bill.id, bill]));
  const bills = incoming.bills.filter((bill) => {
    const before = saved.get(bill.id);
    return !before?.updatedAt || (bill.updatedAt ?? '') >= before.updatedAt;
  });
  return {
    trips: mergeList(current.trips, trips),
    members: mergeList(current.members, incoming.members),
    bills: mergeList(current.bills, bills),
    settlements: mergeList(current.settlements, incoming.settlements),
    waivers: mergeList(current.waivers, incoming.waivers),
  };
}
