import { useMemo, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Amount, balanceTone } from '../components/Amount';
import { AppBar, BarButton } from '../components/AppBar';
import { Avatar } from '../components/Avatar';
import { CategoryIcon, Icon } from '../components/Icon';
import { SettleSheet, type SettlePrefill } from '../components/SettleSheet';
import { Sheet } from '../components/Sheet';
import { showToast } from '../components/Toast';
import { formatBaht } from '../core/money';
import { HOME_CURRENCY, currencyOf, formatMoney, isUsableRate } from '../core/currency';
import type { Category } from '../core/types';
import { CATEGORY_LABEL, formatDate } from '../lib/format';
import { buildShareText, copyToClipboard } from '../lib/summary';
import { SHARE_LENGTH_WARNING, encodeShare, shareUrl } from '../lib/shareLink';
import {
  selectOutstanding,
  selectTripBills,
  selectTripMembers,
  selectTripSettlements,
  selectTripWaivers,
  useTripStore,
} from '../store/tripStore';
import { serialize } from '../store/export';

type Filter = 'all' | 'problem' | Category;

export function TripDashboardScreen() {
  const { tripId = '' } = useParams();
  const navigate = useNavigate();
  const state = useTripStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [prefill, setPrefill] = useState<SettlePrefill | undefined>();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sharing, setSharing] = useState(false);

  const trip = state.trips[tripId];
  const members = useMemo(() => selectTripMembers(state, tripId), [state, tripId]);
  const bills = useMemo(() => selectTripBills(state, tripId), [state, tripId]);
  const outstanding = useMemo(() => selectOutstanding(state, tripId), [state, tripId]);

  if (!trip) return <Navigate to="/" replace />;

  const nameOf = (id: string) => members.find((member) => member.id === id)?.name ?? '?';
  const memberOf = (id: string) => members.find((member) => member.id === id);

  /**
   * ไม่มีตัวกรอง "ยังไม่เคลียร์" แล้ว
   * เพราะการชำระเป็นยอดสุทธิทั้งทริป ไม่ได้ผูกกับบิลใบไหน (ตามสเปคข้อ 5.3)
   * จะบอกว่า "บิลใบนี้เคลียร์แล้ว" ไม่ได้โดยไม่เดาเอาเองว่าเงินที่โอนไปหักบิลใบไหนก่อน
   * ตัวกรองที่ทำได้จริงและมีประโยชน์คือบิลที่ยอดยังไม่ตรง ซึ่งต้องกลับไปแก้
   */
  const problemBillIds = new Set(
    outstanding.bills.filter((entry) => entry.skipped || entry.problems.length > 0).map((entry) => entry.bill.id),
  );

  const visibleBills = bills.filter((bill) => {
    if (filter === 'all') return true;
    if (filter === 'problem') return problemBillIds.has(bill.id);
    return bill.category === filter;
  });

  const plan = outstanding.settlementPlan;

  const rate = trip.defaultCurrency ? trip.rates?.[trip.defaultCurrency] : undefined;
  const filters: Filter[] = [
    'all',
    ...(problemBillIds.size > 0 ? (['problem'] as Filter[]) : []),
    // หมวดที่ไม่มีบิลเลย กดไปก็ว่างเปล่า ไม่ต้องโผล่มาให้เลือก
    ...(Object.keys(CATEGORY_LABEL) as Category[]).filter((category) =>
      bills.some((bill) => bill.category === category),
    ),
  ];

  const shared = () => ({
    trips: [trip],
    members,
    bills,
    settlements: selectTripSettlements(state, tripId),
    waivers: selectTripWaivers(state, tripId),
  });

  return (
    <div className="min-h-dvh pb-32">
      <AppBar
        title={trip.name}
        subtitle={`${members.length} คน · ${bills.length} บิล`}
        back="/"
        action={
          <span className="flex">
            <BarButton icon="share" label="แชร์ทริป" onClick={() => setSharing(true)} />
            <BarButton
              icon="settings"
              label="ตั้งค่าทริป"
              onClick={() => navigate(`/trip/${tripId}/settings`)}
            />
          </span>
        }
      />

      <div className="space-y-3 px-4 pt-1">
        {/* a) ยอดที่ต้องทำอะไรสักอย่าง */}
        <section className="card p-4">
          {plan.length === 0 ? (
            <div className="flex items-center gap-3 py-1">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Icon name={bills.length === 0 ? 'receipt' : 'check'} size={24} />
              </span>
              <div>
                <p className="text-[19px] font-semibold">
                  {bills.length === 0
                    ? 'ยังไม่มีบิล'
                    : problemBillIds.size > 0
                      ? 'ยังสรุปไม่ได้'
                      : 'เคลียร์ครบแล้ว'}
                </p>
                <p className="text-[14px] text-ink-soft">
                  {bills.length === 0
                    ? 'เพิ่มบิลแรก แล้วแอปจะคิดให้ว่าใครต้องโอนใคร'
                    : problemBillIds.size > 0
                      ? 'มีบิลที่ยอดไม่ตรง ต้องแก้ก่อน'
                      : 'ตอนนี้ไม่มีใครติดใคร'}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-end justify-between">
                <div>
                  <p className="label">ยังต้องโอนกัน</p>
                  <Amount value={outstanding.totals.outstanding} size="xl" />
                </div>
                <p className="text-[14px] text-ink-soft">โอน {plan.length} ครั้งจบ</p>
              </div>
              <ul className="mt-3 space-y-2">
                {plan.map((transfer) => (
                  <li key={`${transfer.from}-${transfer.to}`}>
                    <button
                      type="button"
                      className="flex min-h-[3.5rem] w-full items-center gap-2 rounded-xl bg-paper-sunk px-3 py-2 text-left active:bg-rule"
                      onClick={() => {
                        setPrefill({
                          fromMemberId: transfer.from,
                          toMemberId: transfer.to,
                          amount: transfer.amount,
                        });
                        setSheetOpen(true);
                      }}
                    >
                      <span className="min-w-0 flex-1 text-[15px]">
                        <span className="font-medium">{nameOf(transfer.from)}</span>
                        <span className="text-ink-soft"> โอนให้ </span>
                        <span className="font-medium">{nameOf(transfer.to)}</span>
                      </span>
                      <Amount value={transfer.amount} size="lg" tone="owed" />
                      <Icon name="next" size={18} className="text-ink-soft" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-2xs text-ink-soft">แตะรายการเมื่อโอนแล้ว เพื่อบันทึก</p>
            </>
          )}
        </section>

        {outstanding.problems.length > 0 && (
          <section className="note-warn">
            <p className="font-semibold">บิลที่ยอดยังไม่ตรง ยังไม่ถูกนับ</p>
            <ul className="mt-1 space-y-1">
              {outstanding.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </section>
        )}

        {/* b) รายการบิล — สิ่งที่คนเปิดมาดูบ่อยสุดรองจากยอดโอน */}
        {bills.length > 0 && (
          <section className="card pt-4">
            <div className="flex items-baseline justify-between px-4">
              <h2 className="text-[16px] font-semibold">บิล</h2>
              <p className="text-[14px] text-ink-soft">
                ใช้ไป <Amount value={outstanding.totals.tripTotal} className="font-semibold text-ink" /> บาท
              </p>
            </div>

            {filters.length > 2 && (
              <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
                {filters.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={filter === entry}
                    className={`chip ${filter === entry ? 'chip-on' : ''}`}
                    onClick={() => setFilter(entry)}
                  >
                    {entry === 'all' ? 'ทั้งหมด' : entry === 'problem' ? 'ยอดไม่ตรง' : CATEGORY_LABEL[entry]}
                  </button>
                ))}
              </div>
            )}

            {visibleBills.length === 0 ? (
              <p className="px-4 py-8 text-center text-[14px] text-ink-soft">ไม่มีบิลในตัวกรองนี้</p>
            ) : (
              <ul className="mt-1 pb-2">
                {visibleBills.map((bill) => {
                  const evaluation = outstanding.bills.find((entry) => entry.bill.id === bill.id);
                  const payerNames = bill.payers.map((payer) => nameOf(payer.memberId)).join(', ');
                  const foreign = Boolean(bill.currency && bill.currency !== HOME_CURRENCY);
                  return (
                    <li key={bill.id}>
                      <Link
                        to={`/trip/${tripId}/bill/${bill.id}`}
                        className="flex min-h-[4rem] items-center gap-3 px-4 py-2 active:bg-paper-sunk"
                      >
                        <CategoryIcon category={bill.category} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-medium leading-relaxed">
                            {bill.title}
                          </span>
                          <span className="block truncate text-2xs text-ink-soft">
                            {formatDate(bill.date)} ·{' '}
                            {bill.treatedBy
                              ? `${nameOf(bill.treatedBy)}เลี้ยง`
                              : `${payerNames || 'ยังไม่ระบุคน'}จ่าย`}
                          </span>
                        </span>
                        <span className="text-right">
                          <Amount value={bill.statedTotal} currency={bill.currency} className="font-medium" />
                          <span className="block text-2xs text-ink-soft">
                            {evaluation?.skipped ? (
                              <span className="font-medium text-owed">ยอดไม่ตรง</span>
                            ) : (
                              foreign && `≈ ${formatMoney(evaluation?.computation.homeTotal ?? 0)} บาท`
                            )}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/* c) สถานะรายคน */}
        <section className="card pt-4">
          <h2 className="px-4 text-[16px] font-semibold">แต่ละคน</h2>
          <ul className="mt-1 pb-2">
            {outstanding.perMember.map((summary) => {
              const member = memberOf(summary.memberId);
              if (!member) return null;
              return (
                <li key={summary.memberId}>
                  <Link
                    to={`/trip/${tripId}/member/${summary.memberId}`}
                    className="flex min-h-[4rem] items-center gap-3 px-4 py-2 active:bg-paper-sunk"
                  >
                    <Avatar member={member} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium leading-relaxed">
                        {member.name}
                      </span>
                      <span className="tnum block text-2xs text-ink-soft">
                        จ่ายไป {formatBaht(summary.paid)} · ส่วนตัวเอง {formatBaht(summary.share)}
                      </span>
                    </span>
                    <span className="text-right">
                      {summary.balance === 0 ? (
                        <span className="text-[14px] text-ink-soft">เคลียร์แล้ว</span>
                      ) : (
                        <>
                          <span className="block text-2xs text-ink-soft">
                            {summary.balance > 0 ? 'ได้คืน' : 'ต้องจ่าย'}
                          </span>
                          <Amount
                            value={Math.abs(summary.balance)}
                            tone={balanceTone(summary.balance)}
                            className="font-semibold"
                          />
                        </>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        {/* d) เครื่องมือเสริม */}
        <section className="grid grid-cols-2 gap-3">
          <Link to={`/trip/${tripId}/wheel`} className="card flex min-h-[4.5rem] items-center gap-3 p-4">
            <Icon name="wheel" size={26} className="text-accent" />
            <span className="text-[14px] font-medium">สุ่มคนเลี้ยง</span>
          </Link>
          <Link to={`/trip/${tripId}/rate`} className="card flex min-h-[4.5rem] items-center gap-3 p-4">
            <Icon name="exchange" size={26} className="text-accent" />
            <span className="min-w-0 text-[14px] font-medium">
              อัตราแลกเงิน
              {trip.defaultCurrency && trip.defaultCurrency !== HOME_CURRENCY && (
                <span className={`tnum block text-2xs font-normal ${isUsableRate(rate) ? 'text-ink-soft' : 'text-owed'}`}>
                  {isUsableRate(rate)
                    ? `${formatMoney(rate.from, trip.defaultCurrency)} ${currencyOf(trip.defaultCurrency).name} = ${formatMoney(rate.to)} บาท`
                    : 'ยังไม่ได้ตั้ง'}
                </span>
              )}
            </span>
          </Link>
        </section>
      </div>

      {/* ปุ่มหลักอยู่ครึ่งล่างของจอ ใช้มือเดียวได้ */}
      <div className="dock fixed inset-x-0 z-30 mx-auto flex max-w-[430px] gap-2 border-t border-rule bg-paper px-4 pt-3">
        <button
          type="button"
          className="btn-quiet flex-1"
          onClick={() => {
            setPrefill(undefined);
            setSheetOpen(true);
          }}
        >
          <Icon name="transfer" />
          บันทึกโอน
        </button>
        <button
          type="button"
          className="btn-primary flex-[1.4]"
          onClick={() => navigate(`/trip/${tripId}/bill/new`)}
        >
          <Icon name="plus" />
          เพิ่มบิล
        </button>
      </div>

      <SettleSheet
        open={sheetOpen}
        tripId={tripId}
        members={members}
        outstanding={outstanding}
        prefill={prefill}
        onClose={() => setSheetOpen(false)}
      />

      <ShareSheet
        open={sharing}
        onClose={() => setSharing(false)}
        title={trip.name}
        buildText={() => buildShareText(trip.name, members, outstanding)}
        // ฝังข้อมูลทั้งทริปไว้ในลิงก์เอง เพื่อนกดแล้วเห็นเลย ไม่ต้องมี server
        buildLink={async () => shareUrl(await encodeShare(shared()))}
        buildFile={() =>
          serialize({
            ...shared(),
            // รูปไม่ได้ไปกับไฟล์นี้ ต้องตัดที่อ้างถึงออก ปลายทางจะได้ไม่เห็นช่องรูปว่าง
            bills: bills.map((bill) => ({ ...bill, photoIds: undefined })),
            settlements: shared().settlements.map((entry) => ({ ...entry, slipPhotoId: undefined })),
          })
        }
      />
    </div>
  );
}

/**
 * แชร์ทริป — สรุปข้อความ หรือลิงก์ที่มีข้อมูลทั้งทริปอยู่ในตัว
 * ต้องบอกก่อนกดว่าในลิงก์มีอะไรบ้าง คนส่งจะได้ตัดสินใจเอง
 */
function ShareSheet({
  open,
  onClose,
  title,
  buildText,
  buildLink,
  buildFile,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  buildText: () => string;
  buildLink: () => Promise<string>;
  buildFile: () => string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** มีแผ่นแชร์ของเครื่องก็ใช้ ส่งเข้าแชตได้เลย ไม่มีค่อยคัดลอก */
  const send = async (data: ShareData, text: string, done: string) => {
    setError(null);
    if (navigator.share) {
      try {
        await navigator.share(data);
        onClose();
        return;
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
      }
    }
    if (await copyToClipboard(text)) {
      showToast(done);
      onClose();
    } else {
      setError('คัดลอกไม่สำเร็จ ลองใหม่อีกครั้ง');
    }
  };

  /** ลิงก์ยาวโดนแอปแชตตัดท้ายได้ ไฟล์ไม่โดน */
  const sendFile = async () => {
    setError(null);
    const name = `${title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'ทริป'}.json`;
    const file = new File([buildFile()], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ title, files: [file] });
        onClose();
        return;
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    showToast('บันทึกไฟล์แล้ว แนบส่งในแชตได้เลย');
    onClose();
  };

  return (
    <Sheet open={open} title="แชร์ทริป" onClose={onClose}>
      <button
        type="button"
        className="btn-primary w-full"
        onClick={() => {
          const text = buildText();
          void send({ title, text }, text, 'คัดลอกสรุปแล้ว');
        }}
      >
        ส่งสรุปเป็นข้อความ
      </button>
      <p className="mt-1.5 text-2xs text-ink-soft">บอกว่าใครต้องโอนให้ใครเท่าไร วางในแชตได้เลย</p>

      <button
        type="button"
        className="btn-quiet mt-4 w-full"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const url = await buildLink();
            await send(
              { title, url },
              url,
              url.length > SHARE_LENGTH_WARNING
                ? 'คัดลอกแล้ว ลิงก์ยาว ถ้าเพื่อนเปิดไม่ได้ให้ส่งเป็นไฟล์'
                : 'คัดลอกลิงก์แล้ว',
            );
          } catch {
            setError('ทำลิงก์ไม่สำเร็จ ลองใหม่อีกครั้ง');
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'กำลังทำลิงก์…' : 'ส่งลิงก์ให้เปิดดูทั้งทริป'}
      </button>
      <p className="mt-1.5 text-2xs text-ink-soft">
        ใครมีลิงก์ก็เปิดดูได้ ในลิงก์มีชื่อทุกคน บิลทุกใบ หมายเหตุ และเลขอ้างอิง แต่ไม่มีรูป
      </p>

      <button type="button" className="btn-quiet mt-4 w-full" onClick={() => void sendFile()}>
        ส่งเป็นไฟล์
      </button>
      <p className="mt-1.5 text-2xs text-ink-soft">
        สำหรับทริปที่บิลเยอะจนลิงก์ยาว เพื่อนเปิดได้ที่ ตั้งค่า → นำไฟล์สำรองเข้า
      </p>
      {error && (
        <p role="alert" className="note-warn mt-3">
          {error}
        </p>
      )}
    </Sheet>
  );
}
