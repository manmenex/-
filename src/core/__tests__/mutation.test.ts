import { describe, expect, it } from 'vitest';
import { withCurrency } from '../../lib/billCurrency';
import { splitLineTotal } from '../../lib/itemEntry';
import { computeBillShares } from '../computeBill';
import { computeBillDebtsDetailed } from '../computeDebts';
import { parseMoney } from '../currency';
import { parseBaht } from '../money';
import { computeOutstanding } from '../settle';
import { splitLineItem } from '../splitItems';
import { validateBill } from '../validate';
import { B, MAN, MEMBERS, OAK, WOO, bill, byRatio, byUnit, equal, item, personal } from './factories';

/**
 * mutation.test.ts — จุดที่ลองทำโค้ดให้ผิดแล้วเทสต์ชุดเดิมจับไม่ได้
 *
 * ทุกข้อในไฟล์นี้มาจากการสุ่มแก้โค้ดคิดเงินทีละจุด (เช่น + เป็น -) แล้วรันเทสต์
 * ข้อที่ยังผ่านทั้งที่โค้ดผิด แปลว่าไม่มีใครเฝ้าตรงนั้นอยู่
 */
describe('ยอดรายคนหลังมีการโอน', () => {
  const dinner = bill({
    items: [item('หมูกระทะ', 300, equal(OAK, MAN))],
    statedTotal: B(300),
    payers: [{ memberId: OAK, amount: B(300) }],
  });
  const transfer = (id: string, amount: number) => ({
    id,
    tripId: 't1',
    fromMemberId: MAN,
    toMemberId: OAK,
    amount: B(amount),
    date: '2025-01-02',
    method: 'cash' as const,
    createdAt: '2025-01-02',
  });
  const result = computeOutstanding({
    members: MEMBERS,
    bills: [dinner],
    settlements: [transfer('s1', 50), transfer('s2', 30)],
    waivers: [],
  });
  const of = (id: string) => result.perMember.find((entry) => entry.memberId === id)!;

  it('โอนสองครั้งต้องบวกสะสม ทั้งฝั่งจ่ายและฝั่งรับ', () => {
    expect(of(MAN)).toMatchObject({ settledOut: B(80), settledIn: 0, balance: -B(70) });
    expect(of(OAK)).toMatchObject({ settledOut: 0, settledIn: B(80), balance: B(70) });
  });

  it('คนที่ไม่เกี่ยวกับบิลเลย ทุกช่องต้องเป็นศูนย์พอดี', () => {
    expect(of(WOO)).toMatchObject({ paid: 0, share: 0, net: 0, settledOut: 0, settledIn: 0, balance: 0 });
  });
});

describe('อ่านตัวเลขที่ไม่มีหลักหน่วย', () => {
  it.each(['.5', '.50'])('%s คือห้าสิบสตางค์ ไม่ใช่หนึ่งบาทครึ่ง', (text) => {
    expect(parseBaht(text)).toBe(50);
    expect(parseMoney(text)).toBe(50);
  });
  it('มีแต่จุด ไม่ใช่ตัวเลข', () => {
    expect(parseMoney('.')).toBeNull();
  });
});

describe('แบ่งตามสัดส่วน', () => {
  it('สัดส่วนที่น้อยกว่าหนึ่งก็นับ', () => {
    const { shares } = splitLineItem(item('ไวน์', 90, byRatio({ [OAK]: 0.5, [MAN]: 0.25 })));
    expect(shares).toEqual({ [OAK]: B(60), [MAN]: B(30) });
  });
  it('คนที่สัดส่วนเป็นศูนย์อยู่ร่วมได้โดยไม่ต้องจ่าย', () => {
    const { shares } = splitLineItem(item('ไวน์', 90, byRatio({ [OAK]: 1, [MAN]: 0 })));
    expect(shares[OAK]).toBe(B(90));
    expect(shares[MAN] ?? 0).toBe(0);
  });
  it('แบ่งเป็นชิ้น คนที่ไม่ได้ชิ้นไหนเลยไม่ทำให้พัง', () => {
    const { shares } = splitLineItem(item('ไก่', 50, byUnit({ [OAK]: 2, [MAN]: 0 }), 2));
    expect(shares[OAK]).toBe(B(100));
  });
});

describe('ตรวจก่อนบันทึก', () => {
  const units = (parts: Record<string, number>) =>
    validateBill(
      bill({
        items: [item('ไก่', 50, byUnit(parts), 3)],
        statedTotal: B(150),
        payers: [{ memberId: OAK, amount: B(150) }],
      }),
      MEMBERS,
    );

  it('แบ่งครบทุกชิ้นบันทึกได้ ขาดหนึ่งชิ้นบันทึกไม่ได้', () => {
    expect(units({ [OAK]: 2, [MAN]: 1 }).canSave).toBe(true);
    expect(units({ [OAK]: 1, [MAN]: 1 }).canSave).toBe(false);
  });

  it('จ่ายไม่ครบ บอกยอดที่ขาดถูกต้อง', () => {
    const short = bill({
      items: [item('ข้าว', 100, personal(MAN))],
      statedTotal: B(100),
      payers: [{ memberId: OAK, amount: B(60) }],
    });
    const { issues } = computeBillDebtsDetailed(short, computeBillShares(short, MEMBERS).shares);
    expect(issues.map((issue) => issue.message).join()).toContain('40.00');
  });
});

describe('ปรับสเกลราคา', () => {
  const thb = bill({ items: [item('ราเมง', 1500, equal(OAK))], statedTotal: B(1500) });

  it('บาทเป็นเยนแล้วกลับ ตัวเลขที่เห็นเท่าเดิม', () => {
    const yen = withCurrency(thb, 'JPY');
    expect(yen.statedTotal).toBe(1500);
    expect(yen.items[0].unitPrice).toBe(1500);
    expect(withCurrency(yen, undefined).statedTotal).toBe(B(1500));
  });
  it('บาทเป็นดอลลาร์ ทศนิยมเท่ากัน ไม่แตะตัวเลข', () => {
    expect(withCurrency(thb, 'USD').statedTotal).toBe(B(1500));
  });
  it('เศษสตางค์ตอนเข้าเยนปัดเป็นตัวใกล้สุด', () => {
    expect(withCurrency({ ...thb, statedTotal: B(99.6) }, 'JPY').statedTotal).toBe(100);
  });
  it('ยอดหนึ่งสตางค์กับจำนวนหนึ่งชิ้น ไม่ถูกรวมหรือหาร', () => {
    expect(splitLineTotal(1, 3)).toEqual({ unitPrice: 1, quantity: 1, merged: true });
    expect(splitLineTotal(500, 1)).toEqual({ unitPrice: 500, quantity: 1, merged: false });
  });
});
