import { currencyOf, type ExchangeRate } from '../core/currency';
import type { Adjustment, Bill, Money } from '../core/types';

/**
 * เปลี่ยนสกุลของบิลที่กรอกราคาไปแล้ว
 *
 * ยอดเก็บเป็นหน่วยย่อย บาทมีทศนิยม 2 เยนไม่มี ถ้าเปลี่ยนแค่ชื่อสกุล
 * 1,500.00 บาทจะกลายเป็น 150,000 เยน ตัวเลขที่คนเห็นต้องเท่าเดิม จึงต้องปรับสเกลให้
 */
export function withCurrency(bill: Bill, code: string | undefined, rate?: ExchangeRate): Bill {
  const shift = currencyOf(code).decimals - currencyOf(bill.currency).decimals;
  const base: Bill = { ...bill, currency: code, exchangeRate: rate };
  if (shift === 0) return base;

  const scale = 10 ** Math.abs(shift);
  const money = (amount: Money): Money =>
    shift > 0 ? amount * scale : Math.round(amount / scale);
  const adjustment = (value: Adjustment): Adjustment =>
    value.mode === 'amount' ? { ...value, value: money(value.value) } : value;

  return {
    ...base,
    items: bill.items.map((item) => ({ ...item, unitPrice: money(item.unitPrice) })),
    payers: bill.payers.map((payer) => ({ ...payer, amount: money(payer.amount) })),
    statedTotal: money(bill.statedTotal),
    discount: adjustment(bill.discount),
    serviceCharge: adjustment(bill.serviceCharge),
    vat: adjustment(bill.vat),
    acceptedDifference: undefined,
    acceptedAmount: undefined,
  };
}
