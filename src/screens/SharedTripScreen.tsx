import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Amount, balanceTone } from '../components/Amount';
import { AppBar } from '../components/AppBar';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import { showToast } from '../components/Toast';
import { formatBaht } from '../core/money';
import { computeOutstanding, type Outstanding } from '../core/settle';
import type { Bill } from '../core/types';
import { CATEGORY_LABEL, formatDate } from '../lib/format';
import { adoptIds, checkLink, decodeShare } from '../lib/shareLink';
import type { AppData } from '../store/export';
import { useTripStore } from '../store/tripStore';

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: AppData; outstanding: Outstanding };

const BAD_LINK = {
  truncated: {
    title: 'ลิงก์มาไม่ครบ',
    hint: 'ท้ายลิงก์ถูกตัดระหว่างส่ง ให้เพื่อนเปิดหน้าแชร์ แล้วเลือก "ส่งเป็นไฟล์" แทน',
  },
  damaged: {
    title: 'ลิงก์เพี้ยนระหว่างส่ง',
    hint: 'ข้อมูลในลิงก์ไม่ตรงกับตอนที่สร้าง จึงไม่เปิดให้ ขอลิงก์ใหม่หรือให้เพื่อนส่งเป็นไฟล์',
  },
  ok: {
    title: 'ลิงก์นี้อ่านไม่ออก',
    hint: 'ลิงก์อาจถูกตัด หรือสร้างจากแอปรุ่นอื่น ลองอัปเดตแอป แล้วขอลิงก์ใหม่จากเพื่อน',
  },
};

/**
 * หน้าดูสรุปทริปที่เพื่อนแชร์มา — อ่านอย่างเดียว
 * ข้อมูลทั้งหมดมาจากในลิงก์ ไม่แตะข้อมูลในเครื่องของคนเปิดเลย
 */
export function SharedTripScreen() {
  const { token = '' } = useParams();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [imported, setImported] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // เปิดลิงก์ที่สองในแท็บเดิม ต้องเริ่มใหม่หมด ไม่ใช่ค้าง "คัดลอกแล้ว" ของลิงก์แรก
    setImported(false);
    setState({ status: 'loading' });
    void decodeShare(token).then((shared) => {
      if (cancelled) return;
      // id ในลิงก์สั้นและซ้ำกันทุกทริป ต้องตั้งใหม่ก่อน ไม่งั้นเก็บสองทริปแล้วทับกัน
      const data = shared && adoptIds(shared, token);
      if (!data || data.trips.length === 0) {
        setState({ status: 'error' });
        return;
      }
      try {
        setState({
          status: 'ready',
          data,
          outstanding: computeOutstanding({
            members: data.members,
            bills: data.bills,
            settlements: data.settlements,
            waivers: data.waivers,
          }),
        });
      } catch {
        setState({ status: 'error' });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (state.status === 'loading') {
    return <div className="flex min-h-dvh items-center justify-center text-sm text-ink-faint">กำลังเปิดลิงก์…</div>;
  }

  if (state.status === 'error') {
    return (
      <div className="min-h-dvh">
        <AppBar title="เปิดลิงก์ไม่ได้" back="/" />
        <div className="px-5 py-16 text-center">
          <p className="text-[17px] font-medium">{BAD_LINK[checkLink(token)].title}</p>
          <p className="mt-1 text-sm text-ink-soft">{BAD_LINK[checkLink(token)].hint}</p>
          <Link to="/" className="btn-primary mt-6 inline-flex w-full">
            ไปหน้าทริปของฉัน
          </Link>
        </div>
      </div>
    );
  }

  const { data, outstanding } = state;
  const trip = data.trips[0];
  const members = data.members;
  const nameOf = (id: string) => members.find((member) => member.id === id)?.name ?? '?';
  const memberOf = (id: string) => members.find((member) => member.id === id);
  const bills: Bill[] = [...data.bills].sort((a, b) => (a.date < b.date ? 1 : -1));

  return (
    <div className="min-h-dvh pb-32">
      <AppBar title={trip.name} subtitle={`${members.length} คน · ${bills.length} บิล · อ่านอย่างเดียว`} back="/" />

      <div className="space-y-3 px-4 pt-1">
      <p className="note">
        นี่คือสรุปที่เพื่อนแชร์มา แก้ไขไม่ได้ และไม่กระทบทริปของคุณเอง
      </p>

      <section className="card p-4">
        {outstanding.settlementPlan.length === 0 ? (
          <p className={outstanding.problems.length > 0 ? 'text-owed' : 'text-[22px] font-semibold text-settled'}>
            {outstanding.problems.length > 0
              ? 'มีบิลที่ยอดไม่ตรง ยังสรุปยอดโอนไม่ได้'
              : 'เคลียร์ครบแล้ว'}
          </p>
        ) : (
          <>
            <p className="text-[17px] font-semibold">
              เคลียร์ทริปนี้ด้วยการโอน {outstanding.settlementPlan.length} ครั้ง
            </p>
            <ul className="mt-4">
              {outstanding.settlementPlan.map((transfer) => (
                <li
                  key={`${transfer.from}-${transfer.to}`}
                  className="flex items-center gap-3 border-b border-rule py-3"
                >
                  <span className="flex items-center gap-1.5">
                    {memberOf(transfer.from) && <Avatar member={memberOf(transfer.from)!} size={26} />}
                    <Icon name="arrow" size={16} className="text-ink-soft" />
                    {memberOf(transfer.to) && <Avatar member={memberOf(transfer.to)!} size={26} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[15px]">
                    {nameOf(transfer.from)} <span className="text-ink-faint">โอนให้</span> {nameOf(transfer.to)}
                  </span>
                  <Amount value={transfer.amount} size="lg" tone="owed" />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card grid grid-cols-3 gap-2 p-4">
        <Stat label="ใช้ไป" value={outstanding.totals.tripTotal} />
        <Stat label="คืนแล้ว" value={outstanding.totals.settledTotal} />
        <Stat label="ยังค้าง" value={outstanding.totals.outstanding} />
      </section>

      <section className="card p-4">
        <h2 className="text-[16px] font-semibold">สถานะรายคน</h2>
        <ul className="mt-1">
          {outstanding.perMember.map((summary) => {
            const member = memberOf(summary.memberId);
            if (!member) return null;
            return (
              <li key={summary.memberId} className="flex items-center gap-2 border-b border-rule py-2.5">
                <Avatar member={member} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] leading-relaxed">{member.name}</span>
                  <span className="tnum block text-2xs text-ink-soft">
                    จ่ายไป {formatBaht(summary.paid)} · ส่วนตัวเอง {formatBaht(summary.share)}
                  </span>
                </span>
                <Amount
                  value={summary.balance}
                  size="md"
                  sign
                  tone={balanceTone(summary.balance)}
                  className="w-20 text-right font-medium"
                />
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card p-4">
        <h2 className="text-[16px] font-semibold">บิลทั้งหมด</h2>
        <ul className="mt-1">
          {bills.map((entry) => (
            <li key={entry.id} className="flex items-baseline gap-3 border-b border-rule py-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px]">{entry.title}</span>
                <span className="mt-0.5 block truncate text-2xs text-ink-soft">
                  {formatDate(entry.date)} · {CATEGORY_LABEL[entry.category]} · จ่ายโดย{' '}
                  {entry.payers.map((payer) => nameOf(payer.memberId)).join(', ') || '—'}
                </span>
              </span>
              <Amount value={entry.statedTotal} currency={entry.currency} />
            </li>
          ))}
        </ul>
      </section>

      </div>

      <div className="dock fixed inset-x-0 z-30 mx-auto max-w-[430px] border-t border-rule bg-paper px-4 pt-3">
        <button
          type="button"
          className="btn-primary w-full"
          disabled={imported}
          onClick={async () => {
            const json = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), ...data });
            const result = await useTripStore.getState().importJSON(json, 'merge');
            setImported(result.ok);
            showToast(
              result.ok ? 'เก็บทริปไว้ในเครื่องแล้ว' : (result.error ?? 'เก็บทริปไม่สำเร็จ'),
            );
          }}
        >
          {imported ? 'คัดลอกเข้าเครื่องแล้ว' : 'เก็บทริปนี้ไว้ในเครื่องฉัน'}
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-2xs text-ink-soft">{label}</p>
      <p className="tnum mt-0.5 text-[13px] font-medium">{formatBaht(value)}</p>
    </div>
  );
}
