import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Amount } from '../components/Amount';
import { AppBar, BarButton } from '../components/AppBar';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { ThemeSheet } from '../components/ThemeSheet';
import { noAutofill } from '../components/Inputs';
import { computeOutstanding } from '../core/settle';
import { currencyOf, formatMoney, isUsableRate } from '../core/currency';
import { loadRateTable, lookupRate, type RateTable } from '../lib/rates';
import { todayISO } from '../store/ids';
import { useTripStore, type TripState } from '../store/tripStore';

/**
 * ใช้ทั้งหน้าแรกและหน้าคลัง
 * ทริปที่เก็บเข้าคลังถูกซ่อนออกจากหน้าแรกไปเลย ไม่ใช่แค่เลื่อนลงล่าง
 * จะได้เหลือแต่ทริปที่กำลังใช้อยู่จริง
 */
export function TripListScreen({ archived = false }: { archived?: boolean }) {
  const navigate = useNavigate();
  const state = useTripStore();
  const [creating, setCreating] = useState(false);
  const [theming, setTheming] = useState(false);

  const { trips, archivedCount } = useMemo(() => {
    const all = Object.values(state.trips).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const wanted = all.filter((trip) => Boolean(trip.archivedAt) === archived);
    return {
      trips: wanted.map((trip) => ({ trip, summary: summarize(state, trip.id) })),
      archivedCount: all.filter((trip) => Boolean(trip.archivedAt)).length,
    };
  }, [state, archived]);

  return (
    <div className={`min-h-dvh ${archived ? 'pb-10' : 'pb-24'}`}>
      <AppBar
        title={archived ? 'ทริปในคลัง' : 'หารบิลทริป'}
        back={archived ? '/' : undefined}
        action={
          archived ? undefined : (
            <>
              <BarButton icon="palette" label="เปลี่ยนธีม" onClick={() => setTheming(true)} />
              <BarButton icon="settings" label="ตั้งค่า" onClick={() => navigate('/settings')} />
            </>
          )
        }
      />

      <ThemeSheet open={theming} onClose={() => setTheming(false)} />

      {!archived && <QuickRateStrip />}

      {trips.length === 0 ? (
        archived ? (
          <div className="card mx-4 px-5 py-12 text-center">
            <p className="text-[19px] font-semibold">ยังไม่มีทริปในคลัง</p>
            <p className="mt-1 text-sm text-ink-soft">
              ทริปที่เคลียร์จบแล้วเก็บเข้าคลังได้จากหน้าตั้งค่าของทริปนั้น
            </p>
          </div>
        ) : (
          <div className="card mx-4 px-5 py-12 text-center">
            <p className="text-[19px] font-semibold">
              {archivedCount > 0 ? 'เก็บเข้าคลังหมดแล้ว' : 'ยังไม่มีทริป'}
            </p>
            <p className="mt-1 text-sm text-ink-soft">
              {archivedCount > 0
                ? 'ไม่มีทริปที่กำลังใช้อยู่'
                : 'สร้างทริปแรก แล้วเริ่มเก็บบิลได้เลย'}
            </p>
            <button type="button" className="btn-primary mt-6 w-full" onClick={() => setCreating(true)}>
              สร้างทริปใหม่
            </button>
          </div>
        )
      ) : (
        <ul className="space-y-3 px-4">
          {trips.map(({ trip, summary }) => (
            <li key={trip.id}>
              <Link
                to={`/trip/${trip.id}`}
                className="card flex min-h-[4.75rem] items-center gap-3 p-4 transition active:scale-[0.99]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px] font-semibold leading-relaxed">{trip.name}</span>
                  <span className="mt-0.5 block text-2xs text-ink-soft">
                    {summary.memberCount} คน · {summary.billCount} บิล
                  </span>
                </span>
                <span className="text-right">
                  <Amount value={summary.total} className="font-semibold" />
                  <span className="mt-0.5 block text-2xs">
                    {summary.billCount === 0 ? (
                      <span className="text-ink-soft">ยังไม่มีบิล</span>
                    ) : summary.problems ? (
                      <span className="text-owed">มีบิลที่ยอดไม่ตรง</span>
                    ) : summary.outstanding === 0 ? (
                      <span className="text-settled">เคลียร์แล้ว</span>
                    ) : (
                      <span className="text-owed">
                        ค้าง <Amount value={summary.outstanding} size="sm" tone="owed" />
                      </span>
                    )}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!archived && archivedCount > 0 && (
        <Link
          to="/archive"
          className="tap flex items-center justify-center gap-1.5 px-5 py-5 text-[14px] text-ink-soft"
        >
          <Icon name="archive" size={18} />
          ดูทริปในคลัง
          <span className="tnum">({archivedCount})</span>
        </Link>
      )}

      {!archived && (
        <div className="dock fixed inset-x-0 z-30 mx-auto max-w-[430px] border-t border-rule bg-paper px-4 pt-3">
          <button type="button" className="btn-primary w-full" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            สร้างทริปใหม่
          </button>
        </div>
      )}

      <NewTripSheet
        open={creating}
        onClose={() => setCreating(false)}
        onCreate={(name, members) => {
          const tripId = useTripStore.getState().createTrip(name, members);
          setCreating(false);
          navigate(`/trip/${tripId}`);
        }}
      />
    </div>
  );
}

function summarize(state: TripState, tripId: string) {
  const members = Object.values(state.members).filter((member) => member.tripId === tripId);
  const bills = Object.values(state.bills).filter((bill) => bill.tripId === tripId);
  const settlements = Object.values(state.settlements).filter((s) => s.tripId === tripId);
  const waivers = Object.values(state.waivers).filter((w) => w.tripId === tripId);

  let outstanding = 0;
  let problems = false;
  let total = 0;
  try {
    const result = computeOutstanding({ members, bills, settlements, waivers });
    outstanding = result.totals.outstanding;
    total = result.totals.tripTotal;
    problems = result.problems.length > 0;
  } catch {
    // คำนวณไม่ได้ ห้ามรวมยอดคนละสกุลมาโชว์แทน บอกไปว่ามีบิลที่ต้องแก้
    problems = true;
  }

  return { memberCount: members.length, billCount: bills.length, total, outstanding, problems };
}

function NewTripSheet({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, members: string[]) => void;
}) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState(['', '', '']);

  const update = (index: number, value: string) => {
    setMembers((current) => current.map((entry, i) => (i === index ? value : entry)));
  };

  const filled = members.map((member) => member.trim()).filter(Boolean);

  const duplicated = new Set(filled).size !== filled.length;

  return (
    <Sheet open={open} title="ทริปใหม่" onClose={onClose}>
      <label className="block">
        <span className="label mb-1 block">ชื่อทริป</span>
        <input
          className="field text-[17px]"
          value={name}
          placeholder="เช่น ทริป Square Enix"
          autoFocus
          {...noAutofill}
          onChange={(event) => setName(event.target.value)}
        />
      </label>

      <p className="mt-6 label">ใครไปบ้าง</p>
      <div className="mt-1 space-y-2">
        {members.map((member, index) => (
          <input
            key={index}
            className="field"
            value={member}
            placeholder={`คนที่ ${index + 1}`}
            aria-label={`ชื่อคนที่ ${index + 1}`}
            enterKeyHint="next"
            {...noAutofill}
            onChange={(event) => update(index, event.target.value)}
          />
        ))}
      </div>
      <button
        type="button"
        className="link"
        onClick={() => setMembers((current) => [...current, ''])}
      >
        เพิ่มคน
      </button>

      {duplicated && (
        <p className="note-warn mt-2">มีชื่อซ้ำกัน ใส่ชื่อเล่นหรือตัวย่อเพิ่มให้แยกออก</p>
      )}

      <button
        type="button"
        className="btn-primary mt-6 w-full"
        disabled={filled.length < 2 || duplicated}
        onClick={() => onCreate(name, filled)}
      >
        {filled.length < 2 ? 'ใส่ชื่ออย่างน้อย 2 คน' : `สร้างทริป ${filled.length} คน`}
      </button>
    </Sheet>
  );
}

/**
 * แถบอัตราแลกเปลี่ยนบนหน้าแรก ไว้เช็กเร็วโดยไม่ต้องเข้าทริป
 *
 * ถ้ามีอัตราอยู่แล้ว (ที่เคยตั้งเอง หรือของ ธปท. วันนี้) จะอ่านได้จากหน้าแรกเลย
 * ไม่ต้องกดเข้าไปด้วยซ้ำ กดเมื่อต้องการคิดเลขจริงๆ เท่านั้น
 */
function QuickRateStrip() {
  const quickRate = useTripStore((state) => state.quickRate);
  const [table, setTable] = useState<RateTable | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadRateTable().then((loaded) => {
      if (!cancelled) setTable(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const code = quickRate.currency ?? 'JPY';
  const saved = quickRate.rates?.[code];
  const reference = lookupRate(table, code, todayISO());
  // ที่ตั้งเองมาก่อน เพราะเป็นเรตที่โดนจริง ไม่มีค่อยใช้ของ ธปท.
  const rate = isUsableRate(saved) ? saved : reference?.rate;

  return (
    <Link
      to="/rate"
      className="mx-4 mb-3 flex min-h-touch items-center gap-2 rounded-xl bg-accent-soft px-4 text-accent"
    >
      <Icon name="exchange" size={18} />
      <span className="flex-1 text-[14px]">
        {rate ? `${currencyOf(code).symbol} ${currencyOf(code).name}` : 'คิดอัตราแลกเปลี่ยน'}
      </span>
      <span className="tnum text-[13px]">
        {rate ? (
          <>
            {formatMoney(rate.from, code)} = {formatMoney(rate.to)} บาท
            
          </>
        ) : (
          <span className="text-accent">เปิดเครื่องคิดเลข</span>
        )}
      </span>
    </Link>
  );
}
