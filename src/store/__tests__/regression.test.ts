import { beforeEach, describe, expect, it } from 'vitest';
import { computeBillShares } from '../../core/computeBill';
import { validateBill, validateSettlement } from '../../core/validate';
import type { Bill, Member } from '../../core/types';
import { withCurrency } from '../../lib/billCurrency';
import { adoptIds, compactIds, decodeShare, encodeShare } from '../../lib/shareLink';
import { mergeData, parse, serialize, type AppData } from '../export';
import { selectOutstanding, selectTripMembers, toAppData, useTripStore } from '../tripStore';

/** บั๊กของรอบตรวจ 1.2 — เลขข้ออ้างอิงอยู่ใน docs/BUGS.md */

const none = { mode: 'none' as const, value: 0, included: false };
const makeBill = (tripId: string, ids: string[], over: Partial<Bill> = {}): Bill => ({
  id: 'bill-1', tripId, title: 'ข้าว', date: '2026-12-01', category: 'food',
  items: [{ id: 'i', name: 'ข้าว', unitPrice: 10000, quantity: 1, split: { mode: 'equal', memberIds: ids } }],
  serviceCharge: none, vat: none, discount: none,
  payers: [{ memberId: ids[0], amount: 10000 }], statedTotal: 10000, ...over,
});
const people = (...ids: string[]): Member[] =>
  ids.map((id, colorSeed) => ({ id, tripId: 't', name: id, colorSeed }));
const store = () => useTripStore.getState();

beforeEach(() => store().resetAll());

describe('บิลที่ตัวเลขเพี้ยนต้องแจ้ง ไม่ใช่ทำให้จอขาว', () => {
  const amount = (value: number) => ({ mode: 'amount' as const, value, included: false });
  const percent = (value: number) => ({ mode: 'percent' as const, value, included: false });
  it.each<[string, Partial<Bill>]>([
    ['ส่วนลดเกินยอด + VAT', { discount: amount(15000), vat: percent(7) }],
    ['ส่วนลด 150%', { discount: percent(150), serviceCharge: percent(10) }],
    ['ค่าบริการทั้งที่ไม่มีรายการ', { items: [], serviceCharge: amount(5000) }],
    ['เปอร์เซ็นต์มหาศาล', { serviceCharge: percent(99999999999999) }],
    ['จำนวนไม่เต็ม', { items: [{ id: 'i', name: 'x', unitPrice: 100, quantity: 1.5, split: { mode: 'equal', memberIds: ['a'] } }] }],
  ])('%s', (_name, over) => {
    const result = validateBill(makeBill('t', ['a', 'b'], over), people('a', 'b'));
    expect(result.canSave).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});

it('ยอมรับส่วนต่างแล้วแก้บิล ต้องถามใหม่', () => {
  const bill = makeBill('t', ['a', 'b'], {
    statedTotal: 11000, payers: [{ memberId: 'a', amount: 11000 }],
    acceptedDifference: true, acceptedAmount: 1000,
  });
  expect(validateBill(bill, people('a', 'b')).canSave).toBe(true);
  const edited = { ...bill, statedTotal: 60000, payers: [{ memberId: 'a', amount: 60000 }] };
  expect(validateBill(edited, people('a', 'b')).canSave).toBe(false);
  // บิลเก่าที่ไม่ได้จดส่วนต่างไว้ ยังเปิดได้เหมือนเดิม
  expect(validateBill({ ...bill, acceptedAmount: undefined }, people('a', 'b')).canSave).toBe(true);
});

it('สกุลไม่มีทศนิยม ห้ามกลืนส่วนต่าง 5 เยนเงียบๆ และข้อความต้องเป็นเยน', () => {
  const yen = makeBill('t', ['a'], {
    currency: 'JPY', exchangeRate: { from: 1000, to: 23500 },
    items: [{ id: 'i', name: 'ราเมง', unitPrice: 1000, quantity: 1, split: { mode: 'personal', memberId: 'a' } }],
    statedTotal: 1005, payers: [{ memberId: 'a', amount: 1005 }],
  });
  const result = computeBillShares(yen, people('a'));
  expect(result.ok).toBe(false);
  expect(result.issues[0].message).toContain('1,005');
});

it('เปลี่ยนสกุลเงินแล้วตัวเลขที่เห็นต้องเท่าเดิม', () => {
  const baht = makeBill('t', ['a'], {
    items: [{ id: 'i', name: 'x', unitPrice: 150000, quantity: 2, split: { mode: 'personal', memberId: 'a' } }],
    statedTotal: 300000, payers: [{ memberId: 'a', amount: 300000 }],
    discount: { mode: 'amount', value: 10000, included: false },
    vat: { mode: 'percent', value: 7, included: false },
  });
  const yen = withCurrency(baht, 'JPY');
  expect(yen.items[0].unitPrice).toBe(1500);
  expect([yen.statedTotal, yen.payers[0].amount, yen.discount.value, yen.vat.value]).toEqual([3000, 3000, 100, 7]);
  // อัตราของสกุลเก่าห้ามติดมา ผู้เรียกต้องบอกเอง
  expect(withCurrency({ ...yen, exchangeRate: { from: 1000, to: 23500 } }, 'USD').exchangeRate).toBeUndefined();
  expect(withCurrency(yen, undefined).statedTotal).toBe(300000);
});

describe('ลิงก์แชร์', () => {
  const build = (name: string): AppData => {
    store().resetAll();
    const tripId = store().createTrip(name, ['เอ', 'บี', 'ซี']);
    const ids = store().trips[tripId].memberIds;
    store().saveBill(makeBill(tripId, ids, { id: `bill-${name}`, title: name }));
    return toAppData(store());
  };

  it('เก็บลิงก์จากสองทริป ต้องได้สองทริปที่ไม่ปนกัน', async () => {
    const tokens = [await encodeShare(build('ญี่ปุ่น')), await encodeShare(build('เกาหลี'))];
    store().resetAll();
    for (const token of [...tokens, tokens[0]]) {
      const data = adoptIds((await decodeShare(token))!, token);
      expect(await store().importJSON(serialize(data), 'merge')).toEqual({ ok: true });
    }
    expect(Object.values(store().trips).map((trip) => trip.name).sort()).toEqual(['ญี่ปุ่น', 'เกาหลี']);
    expect(Object.keys(store().bills)).toHaveLength(2);
    for (const trip of Object.values(store().trips)) {
      expect(selectTripMembers(store(), trip.id)).toHaveLength(3);
      expect(selectOutstanding(store(), trip.id).totals.tripTotal).toBe(10000);
    }
  });

  it('ตั้ง id ใหม่แล้วเศษสตางค์ยังตกที่คนเดิม', () => {
    const data = build('ทริป');
    const shares = (from: AppData) => {
      const nameOf = new Map(from.members.map((member) => [member.id, member.name]));
      const result = computeBillShares(from.bills[0], from.members).shares;
      return Object.fromEntries(Object.entries(result).map(([id, value]) => [nameOf.get(id), value]));
    };
    expect(shares(adoptIds(compactIds(data), 'abc'))).toEqual(shares(compactIds(data)));
  });

  it('ลิงก์ที่ข้อมูลข้างในเพี้ยน ต้องเปิดไม่ได้ ไม่ใช่แสดงเลขมั่ว', async () => {
    const data = build('ทริป');
    data.settlements = [{ id: 's', tripId: 't', fromMemberId: 'a', toMemberId: 'b', amount: 0.5, date: '2026-01-01', method: 'cash' }];
    expect(await decodeShare(await encodeShare(data))).toBeNull();
  });
});

describe('ไฟล์สำรอง', () => {
  it.each<[string, (file: any) => void]>([
    ['บิลเป็น null', (file) => { file.bills[0] = null; }],
    ['ไม่มีผู้จ่าย', (file) => { delete file.bills[0].payers; }],
    ['วิธีแบ่งไม่รู้จัก', (file) => { file.bills[0].items[0].split = { mode: 'magic' }; }],
    ['จำนวนไม่เต็ม', (file) => { file.bills[0].items[0].quantity = 1.5; }],
    ['ยอดติดลบ', (file) => { file.bills[0].statedTotal = -100; }],
    ['คืนเงินครึ่งสตางค์', (file) => { file.settlements = [{ id: 's', amount: 0.5 }]; }],
    ['items ไม่ใช่รายการ', (file) => { file.bills[0].items = {}; }],
  ])('%s ต้องแจ้งเหตุผล และไม่แตะข้อมูลเดิม', async (_name, damage) => {
    const tripId = store().createTrip('เดิม', ['ก', 'ข']);
    store().saveBill(makeBill(tripId, store().trips[tripId].memberIds));
    const before = store().bills;
    const file = JSON.parse(serialize(toAppData(store())));
    damage(file);
    expect(parse(JSON.stringify(file)).error).toBeTruthy();
    expect((await store().importJSON(JSON.stringify(file), 'merge')).ok).toBe(false);
    expect(store().bills).toBe(before);
  });

  it('รวมไฟล์เก่าเข้ามา คนกับการแก้ไขที่ใหม่กว่าต้องไม่หาย', () => {
    const base = (memberIds: string[], title: string, updatedAt: string): AppData => ({
      trips: [{ id: 't', name: 't', createdAt: '', memberIds }],
      members: people(...memberIds), settlements: [], waivers: [],
      bills: [makeBill('t', ['a'], { title, updatedAt })],
    });
    const merged = mergeData(base(['a', 'b', 'd'], 'ใหม่', '2026-12-02'), base(['a', 'b'], 'เก่า', '2026-12-01'));
    expect(merged.trips[0].memberIds).toEqual(['a', 'b', 'd']);
    expect(merged.bills[0].title).toBe('ใหม่');
    const other = mergeData(base(['a'], 'เก่า', '2026-12-01'), base(['a'], 'ใหม่', '2026-12-02'));
    expect(other.bills[0].title).toBe('ใหม่');
  });
});

describe('ลบแล้วต้องไม่ทิ้งของค้าง', () => {
  it('คนที่เป็นแค่คนเลี้ยงก็ลบไม่ได้', () => {
    const tripId = store().createTrip('ทริป', ['ก', 'ข', 'ค']);
    const [a, b, c] = store().trips[tripId].memberIds;
    store().saveBill(makeBill(tripId, [a, b], { treatedBy: c }));
    expect(store().removeMember(c).ok).toBe(false);
  });

  it('ลบคนที่อยู่ในร่าง ร่างต้องไม่เหลือชื่อผี', () => {
    const tripId = store().createTrip('ทริป', ['ก', 'ข', 'ค']);
    const ids = store().trips[tripId].memberIds;
    store().saveDraft({ key: 'k', tripId, step: 1, bill: makeBill(tripId, ids, { treatedBy: ids[2] }), updatedAt: '' });
    expect(store().removeMember(ids[2]).ok).toBe(true);
    const { bill } = store().drafts.k;
    expect(bill.treatedBy).toBeUndefined();
    expect(bill.items[0].split).toEqual({ mode: 'equal', memberIds: ids.slice(0, 2) });
  });

  it('ลบการโอนแล้วเลิกทำได้ครบ', () => {
    const tripId = store().createTrip('ทริป', ['ก', 'ข']);
    const [from, to] = store().trips[tripId].memberIds;
    const id = store().addSettlement({ tripId, fromMemberId: from, toMemberId: to, amount: 5000, slipPhotoId: 'ph-1' });
    const saved = store().settlements[id];
    store().deleteSettlement(id);
    store().restoreSettlement(saved);
    expect(store().settlements[id]).toEqual(saved);
  });

  it('เพิ่มคนหลังลบคน สีไม่ซ้ำกับคนที่ยังอยู่', () => {
    const tripId = store().createTrip('ทริป', ['ก', 'ข', 'ค']);
    store().removeMember(store().trips[tripId].memberIds[0]);
    store().addMember(tripId, 'ง');
    const seeds = selectTripMembers(store(), tripId).map((member) => member.colorSeed);
    expect(new Set(seeds).size).toBe(seeds.length);
  });
});

it('ยอดโอนที่ไม่ใช่จำนวนเต็มบันทึกไม่ได้', () => {
  for (const amount of [NaN, Infinity, 0.5, 1e300]) {
    expect(validateSettlement({ fromMemberId: 'a', toMemberId: 'b', amount }, people('a', 'b'))).not.toEqual([]);
  }
});
