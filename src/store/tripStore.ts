import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { del, get, set } from 'idb-keyval';
import type { ExchangeRate } from '../core/currency';
import type {
  Bill,
  Member,
  Money,
  Settlement,
  SettlementMethod,
  Trip,
  Waiver,
} from '../core/types';
import { computeOutstanding, type Outstanding } from '../core/settle';
import { type AppData, type PhotoBundle, mergeData, parse, photoIdsOf, repairLinks, serialize } from './export';
import { clearPhotos, loadPhoto, pruneOrphanPhotos, savePhoto } from './photos';
import { blobToDataUrl, dataUrlToBlob } from '../lib/image';
import { newId, todayISO } from './ids';
import { useStorageStatus } from './storageStatus';
import { withoutMember } from '../lib/remapBill';

/** draft ของบิลที่กำลังกรอกค้างไว้ — ปิดแอปกลางคันแล้วต้องไม่หาย */
export interface BillDraft {
  key: string;
  tripId: string;
  billId?: string;
  step: number;
  bill: Bill;
  /** แก้ยอดบนบิลเองแล้ว ห้ามให้ยอดวิ่งตามรายการอีก (ร่างเก่าไม่มีค่านี้) */
  totalTouched?: boolean;
  multiPayer?: boolean;
  /** รายการที่พิมพ์ค้างในช่อง ยังไม่ได้กดเพิ่ม */
  pending?: { name: string; price: Money | null; quantity: number; mode: 'total' | 'unit' };
  updatedAt: string;
}

/** อัตราที่ใช้ในเครื่องคิดเลขเร็วบนหน้าแรก ไม่ผูกกับทริปไหน */
export interface QuickRateSettings {
  currency?: string;
  rates?: Record<string, ExchangeRate>;
}

export interface TripState {
  quickRate: QuickRateSettings;
  trips: Record<string, Trip>;
  members: Record<string, Member>;
  bills: Record<string, Bill>;
  settlements: Record<string, Settlement>;
  waivers: Record<string, Waiver>;
  drafts: Record<string, BillDraft>;
  hydrated: boolean;

  createTrip: (name: string, memberNames: string[]) => string;
  renameTrip: (tripId: string, name: string) => void;
  archiveTrip: (tripId: string, archived: boolean) => void;
  deleteTrip: (tripId: string) => void;

  setQuickCurrency: (code: string) => void;
  setQuickRate: (code: string, rate: ExchangeRate) => void;

  setTripCurrency: (tripId: string, code: string | undefined) => void;
  setTripRate: (tripId: string, code: string, rate: ExchangeRate) => void;

  addMember: (tripId: string, name: string) => string;
  renameMember: (memberId: string, name: string) => void;
  removeMember: (memberId: string) => { ok: boolean; reason?: string };

  saveBill: (bill: Bill) => void;
  deleteBill: (billId: string) => void;

  addSettlement: (input: NewSettlement) => string;
  deleteSettlement: (settlementId: string) => void;
  /** ใส่รายการที่เพิ่งลบกลับคืน ใช้กับปุ่มเลิกทำ */
  restoreSettlement: (settlement: Settlement) => void;
  addWaiver: (input: NewWaiver) => string;
  deleteWaiver: (waiverId: string) => void;
  restoreWaiver: (waiver: Waiver) => void;

  saveDraft: (draft: BillDraft) => void;
  clearDraft: (key: string) => void;

  exportJSON: () => Promise<string>;
  importJSON: (
    json: string,
    mode: 'merge' | 'replace',
  ) => Promise<{ ok: boolean; error?: string; unknownMembers?: number }>;
  resetAll: () => void;
}

export interface NewSettlement {
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amount: Money;
  date?: string;
  method?: SettlementMethod;
  refNumber?: string;
  note?: string;
  slipPhotoId?: string;
}

export interface NewWaiver {
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amount: Money;
  reason?: string;
}

/**
 * IndexedDB เป็นที่เก็บหลัก (ข้อมูลอาจโตเกิน quota ของ localStorage)
 * ถ้าเครื่องไหนใช้ไม่ได้ เช่น โหมดส่วนตัวบางเบราว์เซอร์ หรือตอนรันเทส
 * ให้ถอยไปเก็บในหน่วยความจำแทน แอปจะยังทำงานได้ตามปกติในรอบนั้น
 */
const hasIndexedDB = typeof indexedDB !== 'undefined';
const memoryStore = new Map<string, string>();

/** ค่าที่อยู่ในดิสก์ล่าสุดเท่าที่รู้ เหมือนเดิมก็ไม่ต้องเขียนซ้ำ */
let lastSeen: string | null = null;

/**
 * แอปที่ติดตั้งไว้กับแท็บเบราว์เซอร์ใช้ข้อมูลก้อนเดียวกัน
 * ถ้าไม่บอกกัน หน้าต่างที่เปิดค้างจะเขียนข้อมูลเก่าทับของที่เพิ่งเพิ่มจากอีกหน้าต่าง
 */
const channel =
  hasIndexedDB && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('trip-splitter-changes')
    : null;

const idbStorage: StateStorage = {
  getItem: async (name) => {
    if (!hasIndexedDB) return memoryStore.get(name) ?? null;
    try {
      lastSeen = (await get<string>(name)) ?? null;
      useStorageStatus.setState({ unreadable: false });
      return lastSeen;
    } catch (error) {
      // ห้ามคืน null เด็ดขาด แอปจะนึกว่าเป็นเครื่องใหม่ แล้วเขียนข้อมูลว่างทับของจริง
      useStorageStatus.setState({ unreadable: true });
      throw error;
    }
  },
  setItem: async (name, value) => {
    memoryStore.set(name, value);
    if (!hasIndexedDB) return;
    if (useStorageStatus.getState().unreadable || value === lastSeen) return;
    lastSeen = value;
    try {
      await set(name, value);
      channel?.postMessage('changed');
      if (useStorageStatus.getState().saveFailed) useStorageStatus.setState({ saveFailed: false });
    } catch (error) {
      lastSeen = null;
      useStorageStatus.setState({ saveFailed: true });
      console.error('บันทึกลง IndexedDB ไม่สำเร็จ', error);
    }
  },
  removeItem: async (name) => {
    memoryStore.delete(name);
    if (!hasIndexedDB) return;
    try {
      await del(name);
    } catch {
      /* ไม่มีอะไรให้ลบ */
    }
  },
};

const empty = () => ({
  quickRate: {} as QuickRateSettings,
  trips: {} as Record<string, Trip>,
  members: {} as Record<string, Member>,
  bills: {} as Record<string, Bill>,
  settlements: {} as Record<string, Settlement>,
  waivers: {} as Record<string, Waiver>,
  drafts: {} as Record<string, BillDraft>,
});

const dropKey = <T>(record: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...record };
  delete next[key];
  return next;
};

export const useTripStore = create<TripState>()(
  persist(
    (setState, getState) => ({
      ...empty(),
      hydrated: false,

      createTrip: (name, memberNames) => {
        const tripId = newId('trip-');
        const members: Record<string, Member> = {};
        const memberIds: string[] = [];
        memberNames
          .map((memberName) => memberName.trim())
          .filter(Boolean)
          .forEach((memberName, index) => {
            const id = newId('mem-');
            members[id] = { id, tripId, name: memberName, colorSeed: index };
            memberIds.push(id);
          });

        setState((state) => ({
          trips: {
            ...state.trips,
            [tripId]: {
              id: tripId,
              name: name.trim() || 'ทริปใหม่',
              createdAt: new Date().toISOString(),
              memberIds,
            },
          },
          members: { ...state.members, ...members },
        }));
        return tripId;
      },

      renameTrip: (tripId, name) =>
        setState((state) => ({
          trips: { ...state.trips, [tripId]: { ...state.trips[tripId], name } },
        })),

      archiveTrip: (tripId, archived) =>
        setState((state) => ({
          trips: {
            ...state.trips,
            [tripId]: {
              ...state.trips[tripId],
              archivedAt: archived ? new Date().toISOString() : undefined,
            },
          },
        })),

      deleteTrip: (tripId) => {
        setState((state) => {
          const keepMembers = Object.fromEntries(
            Object.entries(state.members).filter(([, member]) => member.tripId !== tripId),
          );
          const filterByTrip = <T extends { tripId: string }>(record: Record<string, T>) =>
            Object.fromEntries(Object.entries(record).filter(([, entry]) => entry.tripId !== tripId));
          return {
            trips: dropKey(state.trips, tripId),
            members: keepMembers,
            bills: filterByTrip(state.bills),
            settlements: filterByTrip(state.settlements),
            waivers: filterByTrip(state.waivers),
            drafts: filterByTrip(state.drafts),
          };
        });
        void sweepPhotos();
      },

      setQuickCurrency: (code) =>
        setState((state) => ({ quickRate: { ...state.quickRate, currency: code } })),

      setQuickRate: (code, rate) =>
        setState((state) => ({
          quickRate: { ...state.quickRate, rates: { ...state.quickRate.rates, [code]: rate } },
        })),

      setTripCurrency: (tripId, code) =>
        setState((state) => ({
          trips: { ...state.trips, [tripId]: { ...state.trips[tripId], defaultCurrency: code } },
        })),

      setTripRate: (tripId, code, rate) =>
        setState((state) => {
          const trip = state.trips[tripId];
          return {
            trips: {
              ...state.trips,
              [tripId]: { ...trip, rates: { ...trip.rates, [code]: rate } },
            },
          };
        }),

      addMember: (tripId, name) => {
        const id = newId('mem-');
        setState((state) => {
          const trip = state.trips[tripId];
          // นับจากจำนวนคนไม่ได้ ลบแล้วเพิ่มใหม่สีจะซ้ำกับคนที่ยังอยู่
          const seeds = trip.memberIds.map((memberId) => state.members[memberId]?.colorSeed ?? -1);
          const colorSeed = Math.max(-1, ...seeds) + 1;
          return {
            members: {
              ...state.members,
              [id]: { id, tripId, name: name.trim(), colorSeed },
            },
            trips: { ...state.trips, [tripId]: { ...trip, memberIds: [...trip.memberIds, id] } },
          };
        });
        return id;
      },

      renameMember: (memberId, name) =>
        setState((state) => ({
          members: { ...state.members, [memberId]: { ...state.members[memberId], name } },
        })),

      removeMember: (memberId) => {
        const state = getState();
        const member = state.members[memberId];
        if (!member) return { ok: false, reason: 'ไม่พบสมาชิกคนนี้' };

        const usedInBill = Object.values(state.bills).some(
          (bill) =>
            bill.tripId === member.tripId &&
            (bill.treatedBy === memberId ||
              bill.payers.some((payer) => payer.memberId === memberId) ||
              bill.items.some((item) => splitTouches(item.split, memberId))),
        );
        if (usedInBill) {
          return { ok: false, reason: 'ลบไม่ได้ เพราะมีบิลที่อ้างถึงคนนี้อยู่' };
        }
        const usedInSettlement = [
          ...Object.values(state.settlements),
          ...Object.values(state.waivers),
        ].some((entry) => entry.fromMemberId === memberId || entry.toMemberId === memberId);
        if (usedInSettlement) {
          return { ok: false, reason: 'ลบไม่ได้ เพราะมีประวัติการคืนเงินของคนนี้อยู่' };
        }

        setState((current) => {
          const trip = current.trips[member.tripId];
          return {
            drafts: Object.fromEntries(
              Object.entries(current.drafts).map(([key, draft]) => [
                key,
                { ...draft, bill: withoutMember(draft.bill, memberId) },
              ]),
            ),
            members: dropKey(current.members, memberId),
            trips: {
              ...current.trips,
              [trip.id]: {
                ...trip,
                memberIds: trip.memberIds.filter((id) => id !== memberId),
              },
            },
          };
        });
        return { ok: true };
      },

      saveBill: (bill) =>
        setState((state) => ({
          bills: { ...state.bills, [bill.id]: { ...bill, updatedAt: new Date().toISOString() } },
        })),

      deleteBill: (billId) => {
        setState((state) => ({
          bills: dropKey(state.bills, billId),
          drafts: Object.fromEntries(
            Object.entries(state.drafts).filter(([, draft]) => draft.billId !== billId),
          ),
        }));
        void sweepPhotos();
      },

      addSettlement: (input) => {
        const id = newId('set-');
        setState((state) => ({
          settlements: {
            ...state.settlements,
            [id]: {
              id,
              tripId: input.tripId,
              fromMemberId: input.fromMemberId,
              toMemberId: input.toMemberId,
              amount: input.amount,
              date: input.date ?? todayISO(),
              method: input.method ?? 'promptpay',
              refNumber: input.refNumber,
              note: input.note,
              slipPhotoId: input.slipPhotoId,
            },
          },
        }));
        return id;
      },

      deleteSettlement: (settlementId) => {
        // ยังไม่ลบรูปสลิป เผื่อกดเลิกทำ รอบกวาดตอนเปิดแอปครั้งหน้าจะเก็บให้เอง
        setState((state) => ({ settlements: dropKey(state.settlements, settlementId) }));
      },

      restoreSettlement: (settlement) =>
        setState((state) => ({
          settlements: { ...state.settlements, [settlement.id]: settlement },
        })),

      addWaiver: (input) => {
        const id = newId('wai-');
        setState((state) => ({
          waivers: {
            ...state.waivers,
            [id]: {
              id,
              tripId: input.tripId,
              fromMemberId: input.fromMemberId,
              toMemberId: input.toMemberId,
              amount: input.amount,
              reason: input.reason,
            },
          },
        }));
        return id;
      },

      deleteWaiver: (waiverId) =>
        setState((state) => ({ waivers: dropKey(state.waivers, waiverId) })),

      restoreWaiver: (waiver) =>
        setState((state) => ({ waivers: { ...state.waivers, [waiver.id]: waiver } })),

      saveDraft: (draft) =>
        setState((state) => ({
          drafts: { ...state.drafts, [draft.key]: { ...draft, updatedAt: new Date().toISOString() } },
        })),

      clearDraft: (key) => setState((state) => ({ drafts: dropKey(state.drafts, key) })),

      // ไฟล์สำรองพารูปไปด้วย ไม่งั้นกู้กลับมาแล้วรูปบิลหายหมด
      exportJSON: async () => {
        const data = toAppData(getState());
        return serialize(data, undefined, await collectPhotos(photoIdsOf(data)));
      },

      importJSON: async (json, mode) => {
        const result = parse(json);
        if (!result.data) return { ok: false, error: result.error };
        const incoming = result.data;
        // ซ่อมหลังรวม คนที่ไฟล์อ้างถึงอาจมีตัวจริงอยู่ในเครื่องนี้แล้ว
        const { data: merged, added } = repairLinks(
          mode === 'replace' ? incoming : mergeData(toAppData(getState()), incoming),
        );

        // เขียนรูปกลับก่อนค่อยเปลี่ยน state ไม่งั้นจอจะ render บิลที่ชี้ไปหารูปที่ยังไม่มี
        await restorePhotos(result.photos);
        setState({
          trips: byId(merged.trips),
          members: byId(merged.members),
          bills: byId(merged.bills),
          settlements: byId(merged.settlements),
          waivers: byId(merged.waivers),
        });
        if (mode === 'replace') void sweepPhotos();
        return added > 0 ? { ok: true, unknownMembers: added } : { ok: true };
      },

      resetAll: () => {
        setState({ ...empty() });
        void clearPhotos();
      },
    }),
    {
      name: 'trip-splitter-v1',
      storage: createJSONStorage(() => idbStorage),
      partialize: ({ quickRate, trips, members, bills, settlements, waivers, drafts }) => ({
        quickRate,
        trips,
        members,
        bills,
        settlements,
        waivers,
        drafts,
      }),
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          // อ่านไม่ได้หรือข้อมูลเสีย ห้ามไปต่อด้วยข้อมูลว่าง App จะขึ้นหน้าให้ลองใหม่
          useStorageStatus.setState({ unreadable: true });
          return;
        }
        if (!useTripStore.getState().hydrated) useTripStore.setState({ hydrated: true });
      },
    },
  ),
);

if (channel) channel.onmessage = () => void useTripStore.persist.rehydrate();

function splitTouches(split: Bill['items'][number]['split'], memberId: string): boolean {
  switch (split.mode) {
    case 'personal':
      return split.memberId === memberId;
    case 'equal':
      return split.memberIds.includes(memberId);
    case 'byUnit':
      return (split.units[memberId] ?? 0) > 0;
    case 'byRatio':
      return (split.ratios[memberId] ?? 0) > 0;
    case 'excluded':
      return false;
  }
}

const byId = <T extends { id: string }>(list: T[]): Record<string, T> =>
  Object.fromEntries(list.map((entry) => [entry.id, entry]));

export function toAppData(state: TripState): AppData {
  return {
    trips: Object.values(state.trips),
    members: Object.values(state.members),
    bills: Object.values(state.bills),
    settlements: Object.values(state.settlements),
    waivers: Object.values(state.waivers),
  };
}

// ── รูปบิล / สลิป ─────────────────────────────────────────────────────────

/**
 * id ของรูปทุกใบที่ยังมีคนอ้างถึง
 *
 * ต้องรวมรูปใน draft ที่กรอกค้างไว้ด้วย บิลนั้นยังไม่ถูกบันทึกลง bills
 * ถ้าไม่นับ การกวาดรูปกำพร้าจะลบรูปที่เพิ่งถ่ายแนบไปเมื่อกี้ทิ้ง
 */
export function photosInUse(state: TripState): Set<string> {
  const ids = photoIdsOf(toAppData(state));
  for (const draft of Object.values(state.drafts)) {
    for (const id of draft.bill.photoIds ?? []) ids.add(id);
  }
  return ids;
}

/** ลบรูปที่ไม่มีบิลหรือการโอนใบไหนอ้างถึงแล้ว เรียกหลังลบของและตอนเปิดแอป */
export async function sweepPhotos(minAgeMs = 0): Promise<number> {
  return pruneOrphanPhotos(photosInUse(useTripStore.getState()), minAgeMs);
}

async function collectPhotos(ids: Set<string>): Promise<PhotoBundle> {
  const bundle: PhotoBundle = {};
  for (const id of ids) {
    const dataUrl = await readPhotoSafely(id);
    if (dataUrl) bundle[id] = dataUrl;
  }
  return bundle;
}

/** รูปใบเดียวอ่านไม่ได้ ไม่ควรทำให้ export ทั้งไฟล์ล้ม ข้อมูลเงินสำคัญกว่ารูป */
async function readPhotoSafely(id: string) {
  try {
    const blob = await loadPhoto(id);
    return blob && (await blobToDataUrl(blob));
  } catch {
    return undefined;
  }
}

async function restorePhotos(photos: PhotoBundle | undefined): Promise<void> {
  if (!photos) return;
  for (const [id, dataUrl] of Object.entries(photos)) {
    try {
      await savePhoto(dataUrlToBlob(dataUrl), id);
    } catch (error) {
      // รูปเสียใบเดียวไม่ควรทำให้ import ทั้งไฟล์ล้ม ข้อมูลเงินสำคัญกว่า
      console.error(`กู้รูป ${id} จากไฟล์สำรองไม่ได้`, error);
    }
  }
}

// ── selectors ────────────────────────────────────────────────────────────

export function selectTripMembers(state: TripState, tripId: string): Member[] {
  const trip = state.trips[tripId];
  if (!trip) return [];
  return trip.memberIds.map((id) => state.members[id]).filter(Boolean);
}

export function selectTripBills(state: TripState, tripId: string): Bill[] {
  return Object.values(state.bills)
    .filter((bill) => bill.tripId === tripId)
    .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
}

export function selectTripSettlements(state: TripState, tripId: string): Settlement[] {
  return Object.values(state.settlements)
    .filter((settlement) => settlement.tripId === tripId)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

export function selectTripWaivers(state: TripState, tripId: string): Waiver[] {
  return Object.values(state.waivers).filter((waiver) => waiver.tripId === tripId);
}

export function selectOutstanding(state: TripState, tripId: string): Outstanding {
  return computeOutstanding({
    members: selectTripMembers(state, tripId),
    bills: selectTripBills(state, tripId),
    settlements: selectTripSettlements(state, tripId),
    waivers: selectTripWaivers(state, tripId),
  });
}
