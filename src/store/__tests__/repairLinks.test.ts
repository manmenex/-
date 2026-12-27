import { describe, expect, it } from 'vitest';
import { computeOutstanding } from '../../core/settle';
import { B, MAN, MEMBERS, OAK, WOO, bill, equal, item } from '../../core/__tests__/factories';
import { RECOVERED_TRIP, UNKNOWN_MEMBER, parse, repairLinks, serialize, type AppData } from '../export';

const TRIP = MEMBERS[0].tripId;
const data = (): AppData => ({
  trips: [{ id: TRIP, name: 'ทดสอบ', createdAt: '2026-01-01T00:00:00.000Z', memberIds: [OAK, MAN, WOO] }],
  members: MEMBERS,
  bills: [
    bill({
      items: [item('ข้าว', 300, equal(OAK, MAN, WOO))],
      payers: [{ memberId: OAK, amount: B(300) }],
      statedTotal: B(300),
    }),
  ],
  settlements: [],
  waivers: [],
});

describe('ข้อมูลที่ชี้ไปหาคนที่ไม่มีอยู่', () => {
  it('ข้อมูลปกติไม่เปลี่ยน', () => {
    const input = data();
    const { data: fixed, added } = repairLinks(structuredClone(input));
    expect(added).toBe(0);
    expect(fixed).toEqual(input);
  });

  it('คนที่ถูกอ้างถึงแต่ไม่มีตัว ได้ชื่อชั่วคราว และยอดรวมทั้งทริปยังเป็นศูนย์', () => {
    const input = data();
    input.settlements = [
      { id: 's1', tripId: TRIP, fromMemberId: 'ghost', toMemberId: OAK, amount: B(100), date: '2026-01-02', method: 'cash' },
    ];
    const { data: fixed, added } = repairLinks(input);
    expect(added).toBe(1);
    expect(fixed.members.find((member) => member.id === 'ghost')?.name).toBe(UNKNOWN_MEMBER);
    expect(fixed.trips[0].memberIds).toContain('ghost');
    const { perMember } = computeOutstanding(fixed);
    expect(perMember.reduce((total, entry) => total + entry.balance, 0)).toBe(0);
    expect(perMember.find((entry) => entry.memberId === 'ghost')?.balance).toBe(B(100));
  });

  it('มีตัวคนแต่หลุดจากรายชื่อทริป ใส่กลับเข้ารายชื่อด้วยชื่อเดิม', () => {
    const input = data();
    input.trips[0].memberIds = [OAK, MAN];
    const { data: fixed, added } = repairLinks(input);
    expect(added).toBe(0);
    expect(fixed.trips[0].memberIds).toEqual([OAK, MAN, WOO]);
  });

  it('บิลที่ทริปหายไป กู้ทริปให้ ไม่ทิ้งบิล', () => {
    const { data: fixed } = repairLinks({ ...data(), trips: [] });
    expect(fixed.trips).toHaveLength(1);
    expect(fixed.trips[0]).toMatchObject({ id: TRIP, name: RECOVERED_TRIP });
    expect([...fixed.trips[0].memberIds].sort()).toEqual([OAK, MAN, WOO].sort());
  });

  it('ไฟล์ที่ไม่บอกว่าใครจ่ายหรือสมาชิกไม่มีชื่อ ไม่รับเข้า', () => {
    const noPayer = JSON.parse(serialize(data()));
    delete noPayer.bills[0].payers[0].memberId;
    expect(parse(JSON.stringify(noPayer)).error).toBeTruthy();
    const noName = JSON.parse(serialize(data()));
    delete noName.members[0].name;
    expect(parse(JSON.stringify(noName)).error).toBeTruthy();
  });
});
