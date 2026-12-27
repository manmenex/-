import type { Bill, Split } from '../core/types';

/** เปลี่ยน id สมาชิกในการแบ่ง คืน null จาก member = ตัดคนนั้นออก */
export function remapSplit(split: Split, member: (id: string) => string | null): Split {
  const keys = (record: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(record).flatMap(([id, value]) => {
        const next = member(id);
        return next === null ? [] : [[next, value]];
      }),
    );
  switch (split.mode) {
    case 'personal': {
      const next = member(split.memberId);
      return next === null ? { mode: 'equal', memberIds: [] } : { mode: 'personal', memberId: next };
    }
    case 'equal':
      return {
        mode: 'equal',
        memberIds: split.memberIds.map(member).filter((id): id is string => id !== null),
      };
    case 'byUnit':
      return { mode: 'byUnit', units: keys(split.units) };
    case 'byRatio':
      return { mode: 'byRatio', ratios: keys(split.ratios) };
    case 'excluded':
      return { mode: 'excluded' };
  }
}

/** เอาคนหนึ่งออกจากบิลทุกจุดที่อ้างถึง ใช้กับร่างที่ยังไม่บันทึกเท่านั้น */
export function withoutMember(bill: Bill, memberId: string): Bill {
  const keep = (id: string) => (id === memberId ? null : id);
  return {
    ...bill,
    items: bill.items.map((item) => ({ ...item, split: remapSplit(item.split, keep) })),
    payers: bill.payers.filter((payer) => payer.memberId !== memberId),
    treatedBy: bill.treatedBy === memberId ? undefined : bill.treatedBy,
    roundingTargetId: bill.roundingTargetId === memberId ? undefined : bill.roundingTargetId,
  };
}
