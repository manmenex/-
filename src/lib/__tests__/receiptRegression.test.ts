import { describe, expect, it } from 'vitest';
import {
  fillMissingCounts,
  looksLikeSequence,
  parseReceipt,
  withNumberRole,
  withQuantity,
  type ReceiptLine,
} from '../receipt';

/** บั๊กที่เจอจากการยิงใบเสร็จสุ่มใส่ตัวแกะ แต่ละข้อมีเลขอ้างอิงใน docs/BUGS.md */

const B = (baht: number) => Math.round(baht * 100);

/** [y, [[ข้อความ, ขอบขวา], ...]] */
const sheet = (rows: [string, number][][]): ReceiptLine[] =>
  rows.map((cells, index) => ({
    text: cells.map(([text]) => text).join(' '),
    y: 100 + index * 40,
    words: cells.map(([text, x1]) => ({ text, x0: x1 - text.length * 12, x1 })),
  }));
const simple = (rows: [string, string][]) =>
  parseReceipt(sheet(rows.map(([name, amount]) => [[name, 400], [amount, 1000]])));

describe('ยอดผิดเงียบ', () => {
  it('จ่ายเงินสดเป็นสองเท่าของยอดพอดี ยอดบิลต้องไม่กลายเป็นเงินสด', () => {
    for (const [total, cash, change] of [['Total', 'Cash', 'Change'], ['รวม', 'เงินสด', 'เงินทอน']]) {
      const parsed = simple([
        ['Fried Rice', '200.00'], ['Tom Yum', '300.00'],
        [total, '500.00'], [cash, '1,000.00'], [change, '500.00'],
      ]);
      expect(parsed.total).toBe(B(500));
      expect(parsed.items).toHaveLength(2);
      expect(parsed.reconciled).toBe(true);
    }
  });

  it('ค่าบริการที่ไม่มียอดรวมย่อยนำหน้า ไม่ใช่อาหารหนึ่งจาน', () => {
    const parsed = simple([
      ['Fried Rice', '100.00'], ['Tom Yum', '200.00'],
      ['Service Charge 10%', '30.00'], ['Total', '330.00'],
    ]);
    expect(parsed.items.map((item) => item.name)).toEqual(['Fried Rice', 'Tom Yum']);
    expect(parsed.serviceCharge).toBe(B(30));
    expect(parsed.total).toBe(B(330));
    expect(parsed.reconciled).toBe(true);
  });

  it('ส่วนลดติดลบต้องส่งต่อเป็นส่วนลด ไม่ใช่หายไป', () => {
    const parsed = simple([
      ['ข้าวผัด', '100.00'], ['ต้มยำ', '200.00'], ['ส่วนลด', '-50.00'], ['ยอดสุทธิ', '250.00'],
    ]);
    expect(parsed.discount).toBe(B(50));
    expect(parsed.total).toBe(B(250));
    expect(parsed.reconciled).toBe(true);
  });

  it('ราคาไม่มีทศนิยมแล้วอ่านเพี้ยน ห้ามบอกว่าตรงกัน', () => {
    expect(simple([['ข้าวผัด', '100'], ['ต้มยำ', '20'], ['รวม', '300']]).reconciled).toBe(false);
    expect(simple([['ข้าวผัด', '100'], ['ต้มยำ', '200'], ['รวม', '300']]).reconciled).toBe(true);
  });

  it('จำนวนรายการท้ายบิลไม่ใช่ยอดรวม', () => {
    const parsed = simple([['A dish', '100'], ['B dish', '200'], ['Total', '300'], ['Total Items', '2']]);
    expect(parsed.total).toBe(B(300));
    const decimals = simple([['Rice', '100.00'], ['Soup', '200.00'], ['Total', '300.00'], ['Total Items', '2']]);
    expect(decimals.items).toHaveLength(2);
  });

  it('สองรายการราคาเท่ากันโดยอ่านบรรทัดรวมไม่เจอ ห้ามบอกว่าตรงกัน', () => {
    expect(simple([['ข้าวผัด', '100.00'], ['ต้มยำ', '100.00']]).reconciled).toBe(false);
  });
});

describe('คำว่ารวมภาษี', () => {
  it('"Gratuity Not Included" ไม่ได้แปลว่าภาษีรวมแล้ว', () => {
    const parsed = simple([
      ['Steak', '10.00'], ['Wine', '20.00'], ['Subtotal', '30.00'], ['Tax', '2.10'],
      ['Total', '32.10'], ['Gratuity Not Included', ''],
    ]);
    expect(parsed.total).toBe(B(32.1));
    expect(parsed.vatIncluded).toBeUndefined();
    expect(parsed.reconciled).toBe(true);
  });

  it('ใบกำกับไทยแบบราคารวม VAT แล้ว ต้องไม่บวกภาษีซ้ำ', () => {
    const parsed = simple([
      ['ข้าวผัด', '121.00'], ['ต้มยำ', '200.00'], ['รวม', '321.00'],
      ['ก่อนภาษี', '300.00'], ['VAT 7%', '21.00'],
    ]);
    expect(parsed.total).toBe(B(321));
    expect(parsed.vatIncluded).toBe(true);
    expect(parsed.reconciled).toBe(true);
  });

  it('ชื่ออาหารที่ขึ้นต้นคล้ายค่าธรรมเนียมยังเป็นอาหาร', () => {
    const names = ['Gratin', 'Taxi Bread', 'Cashew Chicken', 'โอนิกิริ', 'รวมมิตร'];
    const parsed = simple([
      ...names.map((name): [string, string] => [name, '60.00']), ['Total', '300.00'],
    ]);
    expect(parsed.items.map((item) => item.name)).toEqual(names);
  });
});

describe('แยกเลขลำดับออกจากจำนวน', () => {
  const DISHES = ['ข้าวผัด', 'ต้มยำ', 'ผัดไทย', 'ส้มตำ', 'ไก่ย่าง'];
  const table = (lead: string[], amounts: number[], extra: string[] = []) =>
    parseReceipt(sheet([
      ...lead.map((value, index): [string, number][] => [
        ...(value ? [[value, 60] as [string, number]] : []),
        [DISHES[index], 400],
        ...(extra[index] ? [[extra[index], 640] as [string, number]] : []),
        [amounts[index].toFixed(2), 1000],
      ]),
      [['รวม', 400], [amounts.reduce((a, b) => a + b, 0).toFixed(2), 1000]],
    ]));

  it('ลำดับที่ซึ่งอ่านตกไปหนึ่งบรรทัด ยังเป็นลำดับที่', () => {
    const parsed = table(['1', '2', '', '4', '5'], [100, 80, 60, 120, 200]);
    expect(parsed.numberColumn?.role).toBe('sequence');
    expect(parsed.items.map((item) => item.quantity)).toEqual([1, 1, 1, 1, 1]);
  });

  it('มีทั้งลำดับที่และจำนวน เลือกถูกคอลัมน์ และชื่อไม่มีเลขติดมา', () => {
    const parsed = table(['1', '2', '3', '4'], [100, 160, 60, 120], ['1', '2', '1', '3']);
    expect(parsed.items.map((item) => item.quantity)).toEqual([1, 2, 1, 3]);
    expect(parsed.items.map((item) => item.name)).toEqual(DISHES.slice(0, 4));
  });

  it('เลขมีจุดหรือตัวคูณติดมา ("1." กับ "x2")', () => {
    const parsed = table(['1.', '2.', '3.', '4.'], [100, 160, 60, 120], ['x1', 'x2', 'x1', 'x3']);
    expect(parsed.items.map((item) => item.quantity)).toEqual([1, 2, 1, 3]);
  });

  it('จำนวนที่สั่งซึ่ง OCR อ่านเลข 1 เป็น l ยังนับเป็นหนึ่ง', () => {
    const parsed = table(['2', 'l', '3', '2', '1'], [100, 80, 60, 120, 200]);
    expect(parsed.numberColumn).toEqual({ role: 'quantity', values: [2, 1, 3, 2, 1] });
  });

  it('หัวตารางเขียนบอกไว้ เชื่อหัวตาราง', () => {
    const head: [string, number][] = [['ลำดับ', 70], ['รายการ', 400], ['จำนวน', 650], ['ราคา', 1000]];
    const body = [['1', '2'], ['2', '4']].map(([no, qty], index): [string, number][] => [
      [no, 60], [DISHES[index], 400], [qty, 640], ['80.00', 1000],
    ]);
    const parsed = parseReceipt(sheet([head, ...body, [['รวม', 400], ['160.00', 1000]]]));
    expect(parsed.items.map((item) => item.quantity)).toEqual([2, 4]);
  });

  it('ราคาไม่มีทศนิยมก็ยังแยกคอลัมน์จำนวนได้', () => {
    const parsed = parseReceipt(sheet([
      ...['2', '1', '3', '1'].map((qty, index): [string, number][] => [
        [qty, 60], [DISHES[index], 400], [String([120, 80, 150, 60][index]), 1000],
      ]),
      [['รวม', 400], ['410', 1000]],
    ]));
    expect(parsed.items.map((item) => item.quantity)).toEqual([2, 1, 3, 1]);
    expect(parsed.reconciled).toBe(true);
  });

  it('ผู้ใช้สลับความหมายของเลขเองได้ และยอดบรรทัดไม่เปลี่ยน', () => {
    const parsed = table(['1', '2', '3', '4'], [100, 80, 60, 120]);
    const swapped = withNumberRole(parsed, 'quantity');
    expect(swapped.items.map((item) => item.quantity)).toEqual([1, 2, 3, 4]);
    expect(swapped.items.map((item) => item.lineTotal)).toEqual(parsed.items.map((item) => item.lineTotal));
    expect(withNumberRole(swapped, 'sequence').items).toEqual(parsed.items);
  });

  it('จำนวนจริงที่บังเอิญไม่ไล่ ไม่โดนนับเป็นลำดับ', () => {
    expect(looksLikeSequence([1, 1, 2, 1, 3])).toBe(false);
    expect(looksLikeSequence([2, 1, 3])).toBe(false);
    expect(looksLikeSequence([1, 2, null, 4])).toBe(true);
  });
});

it('ใบขนาดเล็กลงครึ่งหนึ่งต้องแกะได้เหมือนเดิม', () => {
  const full = sheet([
    [['2', 60], ['Fried', 200], ['Rice', 270], ['50.00', 700], ['100.00', 1000]],
    [['1', 60], ['Tom', 150], ['Yum', 230], ['80.00', 700], ['80.00', 1000]],
    [['3', 60], ['Pad', 150], ['Thai', 230], ['40.00', 700], ['120.00', 1000]],
    [['Total', 200], ['300.00', 1000]],
  ]);
  const half = full.map((line) => ({
    ...line,
    words: line.words?.map((word) => ({ ...word, x0: word.x0 / 2, x1: word.x1 / 2 })),
  }));
  expect(parseReceipt(half).items).toEqual(parseReceipt(full).items);
});

describe('บังเอิญลงตัว ห้ามบอกว่าตรงกัน', () => {
  it('ราคาจานสุดท้ายเท่ากับผลบวกข้างบน และใบไม่มีบรรทัดยอดรวม', () => {
    const parsed = simple([
      ['Fried Rice', '10.00'], ['Tom Yum', '70.00'], ['Iced Tea', '80.00'], ['Green Curry', '160.00'],
    ]);
    expect(parsed.reconciled).toBe(false);
  });

  it('สามจานราคาเท่ากัน ไม่ใช่ยอดรวมที่พิมพ์ซ้ำ', () => {
    const rows: [string, string][] = [['Fried Rice', '230.00'], ['Tom Yum', '230.00'], ['Iced Tea', '230.00']];
    expect(simple(rows).reconciled).toBe(false);
  });

  it('มีบรรทัดยอดรวมที่ใหญ่กว่ายอดที่คิดได้ แปลว่าหยุดเร็วไป', () => {
    const parsed = simple([
      ['Fried Rice', '30'], ['Tom Yum', '60'], ['Iced Tea', '200'], ['Green Curry', '290'],
      ['ไก่ย่าง', '190'], ['Total', '760'],
    ]);
    expect(parsed.reconciled).toBe(false);
  });

  it('คำว่ารวมที่อ่านเพี้ยนนิดเดียวยังเชื่อได้', () => {
    const rows: [string, string][] = [['ข้าวผัด', '100.00'], ['ต้มยำ', '200.00'], ['ขอดรวม', '300.00']];
    expect(simple(rows)).toMatchObject({ reconciled: true, total: B(300) });
  });
});

describe('ชื่อสินค้าที่หน้าตาเหมือนค่าธรรมเนียม', () => {
  it('"ภาษีเจริญ" เป็นชื่อย่าน ไม่ใช่ภาษี', () => {
    const parsed = simple([['น้ำเปล่า', '83.99'], ['ภาษีเจริญบะหมี่', '68.82'], ['Grand Total', '152.81']]);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.vat).toBeUndefined();
    expect(parsed.reconciled).toBe(true);
  });

  it('คำไทยที่มีช่องว่างแทรกกลางคำ ยังเป็นค่าบริการ ไม่ใช่อาหาร', () => {
    const parsed = simple([
      ['Fried Rice', '100.00'], ['Tom Yum', '200.00'], ['ค่าบริกา ร 10%', '30.00'], ['ยอ ดสุทธิ', '330.00'],
    ]);
    expect(parsed.items).toHaveLength(2);
    expect(parsed).toMatchObject({ reconciled: true, serviceCharge: B(30), total: B(330) });
  });

  it('ยืนยันไม่ได้ว่าเป็นค่าบริการ ต้องให้คนดูเอง', () => {
    for (const [name, price, total] of [['Service Dog Biscuit', '66.23', '166.50'], ['Tax', '96.57', '196.84']]) {
      expect(simple([['ไก่ย่าง', '100.27'], [name, price], ['Grand Total', total]]).reconciled).toBe(false);
    }
  });

  it('ค่าบริการจริงที่อ่านชื่อเพี้ยน แต่เป็นเปอร์เซ็นต์ลงตัว ยังผ่าน', () => {
    const parsed = simple([
      ['Fried Rice', '100.00'], ['Tom Yum', '200.00'], ['Service Chorgee', '30.00'], ['Total', '330.00'],
    ]);
    expect(parsed).toMatchObject({ reconciled: true, serviceCharge: B(30) });
  });
});

describe('จำนวนที่อ่านไม่เห็น', () => {
  const rows = (counts: (string | null)[]) =>
    sheet([
      [['สินค้า', 200], ['Qty', 600], ['ราคารวม', 1000]],
      ...counts.map((count, index): [string, number][] => [
        [`Dish ${'ABCDE'[index]}`, 300],
        ...(count ? [[count, 600] as [string, number]] : []),
        ['180.00', 1000],
      ]),
      [['Total', 200], [`${180 * counts.length}.00`, 1000]],
    ]).map((line) => ({ ...line, height: 24 }));

  it('บอกตรงบรรทัดที่ไม่เห็นเลข บรรทัดอื่นไม่ต้องเตือน', () => {
    const parsed = parseReceipt(rows(['2', '1', null, '3', '1']));
    expect(parsed.reconciled).toBe(true);
    expect(parsed.items.map((item) => Boolean(item.quantityUnsure))).toEqual([false, false, true, false, false]);
  });

  it('ผู้ใช้บอกจำนวนแล้วยอดบรรทัดเท่าเดิมและเลิกเตือน', () => {
    const fixed = withQuantity(parseReceipt(rows(['2', '1', null, '3', '1'])), 2, 2).items[2];
    expect(fixed).toMatchObject({ quantity: 2, unitPrice: B(90), lineTotal: B(180) });
    expect(fixed.quantityUnsure).toBeUndefined();
  });

  it('เติมจากการอ่านรอบสอง โดยไม่แตะราคา', () => {
    const merged = fillMissingCounts(rows(['2', '1', null, '3', '1']), rows(['2', '1', '4', '3', '1']));
    const parsed = parseReceipt(merged);
    expect(parsed.items[2]).toMatchObject({ quantity: 4, lineTotal: B(180) });
    expect(parsed.items.some((item) => item.quantityUnsure)).toBe(false);
  });

  it('หัวตารางไทยที่โดนซอยเป็นตัวๆ ก็ยังรู้ว่าคอลัมน์ไหนคือจำนวน', () => {
    // จากใบจำลองที่มืด: อ่านเลขจำนวนได้แค่ 3 จาก 5 บรรทัด ต้องพึ่งหัวตาราง
    const letters = (text: string, from: number) =>
      [...text].map((letter, index): [string, number] => [letter, from + index * 12]);
    const lines = rows(['2', '1', null, null, '3']);
    lines[0] = { ...sheet([[...letters('รายการ', 200), ...letters('จํานวน', 560), ...letters('รวม', 976)]])[0], height: 24 };
    const parsed = parseReceipt(lines);
    expect(parsed.numberColumn?.role).toBe('quantity');
    expect(parsed.items.map((item) => item.quantity)).toEqual([2, 1, 1, 1, 3]);
    expect(parsed.items.map((item) => Boolean(item.quantityUnsure))).toEqual([false, false, true, true, false]);
  });

  it('ไม่มีหัวตารางและเห็นเลขแค่ครึ่งใบ เตือนทุกบรรทัดแทนที่จะเดาว่า 1', () => {
    const parsed = parseReceipt(rows(['2', '1', null, null, '3']).slice(1));
    expect(parsed.items.every((item) => item.quantityUnsure)).toBe(true);
  });
});
