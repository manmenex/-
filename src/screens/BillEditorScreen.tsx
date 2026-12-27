import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Amount } from '../components/Amount';
import { AppBar } from '../components/AppBar';
import { Avatar } from '../components/Avatar';
import { Icon } from '../components/Icon';
import {
  MoneyInput,
  PercentInput,
  QuantityInput,
  Stepper,
  TextField,
  noAutofill,
} from '../components/Inputs';
import { PhotoAttach } from '../components/PhotoAttach';
import { ReceiptScanner } from '../components/ReceiptScanner';
import { ScanAmount } from '../components/ScanAmount';
import { Sheet } from '../components/Sheet';
import { showToast } from '../components/Toast';
import { WheelOfFate } from '../components/WheelOfFate';
import { sumMoney, sumShares } from '../core/money';
import {
  CURRENCIES,
  HOME_CURRENCY,
  currencyOf,
  formatMoney,
  isUsableRate,
  toHome,
  type ExchangeRate,
} from '../core/currency';
import { lineTotalOf, splitAssignedItems } from '../core/splitItems';
import { computeOutstanding } from '../core/settle';
import { validateBill } from '../core/validate';
import type { Adjustment, Bill, Category, LineItem, Member, Money, Split, Trip } from '../core/types';
import { leaveLayers, useBackClose } from '../lib/backStack';
import { withCurrency } from '../lib/billCurrency';
import { CATEGORIES, CATEGORY_LABEL, formatDate } from '../lib/format';
import { splitLineTotal } from '../lib/itemEntry';
import { payersAfterTreat } from '../lib/treat';
import { lookupRate, loadRateTable, type RateTable } from '../lib/rates';
import { newId, todayISO } from '../store/ids';
import {
  selectTripBills,
  selectTripMembers,
  selectTripSettlements,
  selectTripWaivers,
  useTripStore,
} from '../store/tripStore';

const STEPS = ['รายการ', 'หารกัน', 'ตรวจยอด'];
const LAST_STEP = STEPS.length;

/** ร่างที่ค้างจากเวอร์ชัน 6 ขั้น ต้องเปิดต่อได้ ไม่ใช่เด้งไปหน้าที่ไม่มีแล้ว */
const stepFromDraft = (step: number | undefined): number =>
  Math.min(LAST_STEP, Math.max(1, Math.trunc(step ?? 1) || 1));

/** ไม่ได้ใส่ชื่อร้านก็บันทึกได้ ใช้ชื่อรายการแรกแทน จะได้ไม่ต้องหยุดคิดชื่อหน้าร้าน */
const fallbackTitle = (bill: Bill): string => bill.items[0]?.name ?? 'บิลไม่มีชื่อ';
const withTitle = (bill: Bill): Bill =>
  bill.title.trim() ? { ...bill, title: bill.title.trim() } : { ...bill, title: fallbackTitle(bill) };

const emptyAdjustment = (): Adjustment => ({ mode: 'none', value: 0, included: false });

/** บิลใหม่หยิบสกุลเงินและอัตราที่ทริปจำไว้มาใช้ จะได้ไม่ต้องเลือกใหม่ทุกบิล */
function blankBill(tripId: string, trip?: Trip): Bill {
  const currency = trip?.defaultCurrency;
  return {
    id: newId('bill-'),
    tripId,
    title: '',
    date: todayISO(),
    category: 'food',
    items: [],
    serviceCharge: emptyAdjustment(),
    vat: emptyAdjustment(),
    discount: emptyAdjustment(),
    payers: [],
    statedTotal: 0,
    currency,
    exchangeRate: currency ? trip?.rates?.[currency] : undefined,
  };
}

/**
 * แยกตัวเปลือกออกมาเพื่อใส่ key
 * หน้าบิลใหม่กับหน้าแก้บิลใช้คอมโพเนนต์เดียวกัน ถ้าไม่มี key ตอนสลับไปมา
 * ค่าที่กรอกค้างของบิลหนึ่งจะไปโผล่ (และถูกบันทึกทับ) ในอีกบิล
 */
export function BillEditorScreen() {
  const { tripId = '', billId } = useParams();
  const trip = useTripStore((state) => state.trips[tripId]);
  const missing = useTripStore((state) => Boolean(billId) && !state.bills[billId!]);
  const draftKey = `${tripId}:${billId ?? 'new'}`;
  if (!trip) return <Navigate to="/" replace />;
  if (missing) return <Navigate to={`/trip/${tripId}`} replace />;
  return <Editor key={draftKey} trip={trip} billId={billId} draftKey={draftKey} />;
}

function Editor({ trip, billId, draftKey }: { trip: Trip; billId?: string; draftKey: string }) {
  const tripId = trip.id;
  const navigate = useNavigate();
  const location = useLocation();
  // มาจากกงล้อแห่งโชคชะตา: เปิดบิลใหม่โดยตั้งคนเลี้ยงไว้ให้แล้ว
  const presetTreat = (location.state as { treatedBy?: string } | null)?.treatedBy;
  const state = useTripStore();
  const members = useMemo(() => selectTripMembers(state, tripId), [state, tripId]);
  const existing = billId ? state.bills[billId] : undefined;

  const [initial] = useState(() => {
    const draft = useTripStore.getState().drafts[draftKey];
    const base = draft
      ? draft.bill
      : existing
        ? structuredClone(existing)
        : blankBill(tripId, trip);
    // รีเฟรชหน้าแล้วค่านี้ยังอยู่ใน history ห้ามใส่ทับคนเลี้ยงที่ผู้ใช้แก้ไปแล้ว
    const bill = presetTreat && !draft ? { ...base, treatedBy: presetTreat } : base;
    if (bill.acceptedDifference && bill.acceptedAmount === undefined) {
      // บิลเก่าจดไว้แค่ว่ายอมรับ ไม่ได้จดว่าเท่าไร ยึดส่วนต่างตอนนี้เป็นตัวที่ยอมรับ
      const { difference } = validateBill(bill, members).computation.audit;
      return { draft, bill: { ...bill, acceptedAmount: difference } };
    }
    return { draft, bill };
  });
  const { draft } = initial;
  const [bill, setBill] = useState<Bill>(initial.bill);
  const [step, setStep] = useState(() => stepFromDraft(draft?.step));
  /**
   * บิลเดิมที่ยอดตรงกับรายการอยู่แล้ว ให้ยอดวิ่งตามรายการต่อไป
   * ไม่งั้นแก้บิลเพิ่มเบียร์ขวดเดียว ยอดค้างที่เดิม แล้วขึ้นว่าไม่ตรงโดยไม่รู้ว่าทำไม
   */
  const [totalTouched, setTotalTouched] = useState(() => {
    if (draft?.totalTouched !== undefined) return draft.totalTouched;
    if (!existing) return false;
    return validateBill(existing, members).computation.audit.computedTotal !== existing.statedTotal;
  });
  const [changeReview, setChangeReview] = useState<MemberChange[] | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [multiPayer, setMultiPayer] = useState(
    () => draft?.multiPayer ?? initial.bill.payers.length > 1,
  );
  /** รายการที่พิมพ์ค้างไว้แต่ยังไม่ได้กดเพิ่ม */
  const [pending, setPending] = useState<PendingItem>(() => draft?.pending ?? NO_PENDING);

  /**
   * เก็บร่างเฉพาะเมื่อมีการแก้จริง
   * ของเดิมเก็บตั้งแต่เปิดหน้า แค่แวะเข้ามาดูแล้วออกก็กลายเป็น "มีร่างค้าง"
   */
  const saved = useRef(JSON.stringify(initial.bill));
  const finished = useRef(false);
  useEffect(() => {
    if (finished.current) return;
    const typing = pending.name !== '' || pending.price !== null;
    if (!draft && step === 1 && !typing && JSON.stringify(bill) === saved.current) return;
    useTripStore.getState().saveDraft({
      key: draftKey,
      tripId,
      billId,
      step,
      bill,
      totalTouched,
      multiPayer,
      pending: typing ? pending : undefined,
      updatedAt: '',
    });
  }, [bill, step, totalTouched, multiPayer, pending, draft, draftKey, tripId, billId]);

  const validation = useMemo(() => validateBill(withTitle(bill), members), [bill, members]);

  // ยอดบนบิลตามค่าที่คำนวณได้ จนกว่าผู้ใช้จะแก้เอง
  const computedTotal = validation.computation.audit.computedTotal;
  useEffect(() => {
    if (totalTouched) return;
    if (computedTotal !== bill.statedTotal) {
      setBill((current) => ({ ...current, statedTotal: computedTotal }));
    }
  }, [computedTotal, totalTouched, bill.statedTotal]);

  /**
   * โหมดจ่ายคนเดียว คนนั้นย่อมจ่ายเต็มยอดบิลเสมอ แก้ยอดบิลแล้วให้ตามไปเอง
   * (ห้ามทำในโหมดจ่ายหลายคน ไม่งั้นจะไปทับยอดที่ผู้ใช้กำลังกรอกทีละคน)
   */
  useEffect(() => {
    if (multiPayer) return;
    if (bill.payers.length === 1 && bill.payers[0].amount !== bill.statedTotal) {
      setBill((current) => ({
        ...current,
        payers: [{ ...current.payers[0], amount: current.statedTotal }],
      }));
    }
  }, [multiPayer, bill.statedTotal, bill.payers]);

  // เปลี่ยนขั้นแล้วต้องเริ่มอ่านจากบน ไม่ใช่ค้างอยู่กลางหน้าของขั้นก่อน
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  const patch = useCallback((changes: Partial<Bill>) => {
    setBill((current) => ({ ...current, ...changes }));
  }, []);

  // ปัดกลับทีละขั้น ไม่ใช่หลุดออกจากหน้ากรอกบิลทั้งหน้า
  const goBack = () => setStep((current) => Math.max(1, current - 1));
  useBackClose(step > 1, goBack);
  useBackClose(step > 2, goBack);

  /** ออกจากหน้านี้ กลับไปหน้าที่เปิดมา */
  const leave = () => {
    finished.current = true;
    leaveLayers(() => {
      if (!presetTreat && Number(window.history.state?.idx ?? 0) > 0) navigate(-1);
      else navigate(`/trip/${tripId}`, { replace: true });
    });
  };

  const withPending = (): Bill => {
    const item = itemFromPending(pending, members);
    return item ? { ...bill, items: [...bill.items, item] } : bill;
  };

  /** ชื่อกับราคาที่พิมพ์ค้างในช่องแล้วกดไปต่อ ต้องนับเป็นรายการ ไม่ใช่หายเงียบๆ */
  const flushPending = () => {
    if (!itemFromPending(pending, members)) return;
    setBill(withPending());
    setPending(NO_PENDING);
  };

  const commit = () => {
    useTripStore.getState().saveBill(withTitle(bill));
    useTripStore.getState().clearDraft(draftKey);
    showToast(existing ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มบิลแล้ว');
    leave();
  };

  const save = () => {
    // มีรายการค้างอยู่ ยอดจะเปลี่ยน ต้องให้เห็นยอดใหม่ก่อน ไม่ใช่บันทึกทับไปเลย
    if (itemFromPending(pending, members)) {
      flushPending();
      showToast('เพิ่มรายการที่พิมพ์ค้างไว้ให้แล้ว ตรวจยอดอีกครั้ง');
      return;
    }
    if (!validation.canSave) return;
    // แก้บิลที่มีคนจ่ายไปแล้ว — ต้องแจ้งว่าส่วนต่างเปลี่ยนไปเท่าไร ไม่ลบ settlement เดิม
    if (existing) {
      const changes = balanceChanges(tripId, bill, members);
      if (changes.length > 0) {
        setChangeReview(changes);
        return;
      }
    }
    commit();
  };

  const goTo = (next: number) => {
    flushPending();
    setStep(next);
  };

  /** คืนรายการที่ลบ ลงบนบิลปัจจุบัน ไม่ใช่บิลตอนที่ลบ ระหว่างนั้นอาจแก้อย่างอื่นไปแล้ว */
  const restoreItem = (item: LineItem, at: number) =>
    setBill((current) => {
      if (current.items.some((other) => other.id === item.id)) return current;
      const items = [...current.items];
      items.splice(at, 0, item);
      return { ...current, items };
    });

  const hasContent = Boolean(draft) || JSON.stringify(bill) !== saved.current;
  const touchTotal = () => setTotalTouched(true);
  const foreign = Boolean(bill.currency && bill.currency !== HOME_CURRENCY);

  return (
    <div className="min-h-dvh pb-32">
      <AppBar
        title={existing ? 'แก้ไขบิล' : 'เพิ่มบิล'}
        back={step > 1 ? goBack : `/trip/${tripId}`}
        action={
          hasContent && (
            <button
              type="button"
              className="tap px-3 text-[14px] text-ink-soft"
              onClick={() => setDiscarding(true)}
            >
              {existing ? 'ยกเลิก' : 'ทิ้งบิล'}
            </button>
          )
        }
      />

      <nav aria-label="ขั้นตอน" className="grid grid-cols-3 gap-2 px-4">
        {STEPS.map((title, index) => {
          const current = index + 1 === step;
          return (
            <button
              key={title}
              type="button"
              aria-current={current ? 'step' : undefined}
              className={`min-h-touch border-b-[3px] text-[14px] ${
                current
                  ? 'border-accent font-semibold text-accent'
                  : index + 1 < step
                    ? 'border-accent/40 text-ink'
                    : 'border-rule text-ink-soft'
              }`}
              onClick={() => goTo(index + 1)}
            >
              {index + 1}. {title}
            </button>
          );
        })}
      </nav>

      <div className="space-y-3 px-4 py-4">
        {draft && step === draft.step && (
          <p className="text-2xs text-ink-soft">เปิดต่อจากที่กรอกค้างไว้</p>
        )}
        {step === 1 && (
          <StepItems
            bill={bill}
            patch={patch}
            tripId={tripId}
            members={members}
            multiPayer={multiPayer}
            pending={pending}
            setPending={setPending}
            onTotalTouched={touchTotal}
            onRestore={restoreItem}
            onCurrency={(code, rate) => setBill((current) => withCurrency(current, code, rate))}
          />
        )}
        {step === 2 && (
          <>
            <section className="card p-4">
              <StepPayers
                bill={bill}
                patch={patch}
                members={members}
                multi={multiPayer}
                setMulti={setMultiPayer}
              />
            </section>
            <StepAssign bill={bill} patch={patch} members={members} />
          </>
        )}
        {step === 3 && (
          <>
            <section className="card p-4">
              <StepFees bill={bill} patch={patch} />
            </section>
            <section className="card p-4">
              <StepReview
                bill={bill}
                patch={patch}
                members={members}
                validation={validation}
                onTotalTouched={touchTotal}
              />
            </section>
          </>
        )}
      </div>

      <div className="dock fixed inset-x-0 z-30 mx-auto flex max-w-[430px] items-center gap-2 border-t border-rule bg-paper px-4 pt-3">
        <span className="min-w-0 flex-1">
          <span className="block text-2xs text-ink-soft">ยอดบิล</span>
          <Amount value={bill.statedTotal} size="lg" currency={bill.currency} />
          {bill.statedTotal > 0 && foreign && isUsableRate(bill.exchangeRate) && (
            <span className="block text-2xs text-ink-soft">
              ≈ {formatMoney(toHome(bill.statedTotal, bill.exchangeRate))} บาท
            </span>
          )}
        </span>
        {step < LAST_STEP ? (
          <>
            {/* บิลครบเงื่อนไขแล้วก็ไม่ต้องเดินผ่านหน้าที่เหลือ ข้ามมาบันทึกได้เลย */}
            {validation.canSave && (
              <button type="button" className="btn-quiet" onClick={save}>
                บันทึกเลย
              </button>
            )}
            <button type="button" className="btn-primary min-w-[6.5rem]" onClick={() => goTo(step + 1)}>
              ต่อไป
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn-primary min-w-[9rem]"
            disabled={!validation.canSave}
            onClick={save}
          >
            บันทึกบิล
          </button>
        )}
      </div>

      <Sheet
        open={discarding}
        title={existing ? 'ยกเลิกการแก้ไข' : 'ทิ้งบิลนี้'}
        onClose={() => setDiscarding(false)}
      >
        <p className="text-[15px]">
          {existing
            ? 'บิลเดิมจะยังอยู่ แต่สิ่งที่แก้รอบนี้จะหายไป'
            : 'รายการและรูปที่ใส่ไว้ในบิลนี้จะหายไป'}
        </p>
        <button
          type="button"
          className="btn-danger mt-5 w-full"
          onClick={() => {
            useTripStore.getState().clearDraft(draftKey);
            leave();
          }}
        >
          {existing ? 'ทิ้งการแก้ไข' : 'ทิ้งบิล'}
        </button>
        <button type="button" className="btn-quiet mt-2 w-full" onClick={() => setDiscarding(false)}>
          กรอกต่อ
        </button>
      </Sheet>

      <Sheet
        open={changeReview !== null}
        title="ยอดของบางคนเปลี่ยนไป"
        onClose={() => setChangeReview(null)}
      >
        <p className="text-[13px] text-ink-soft">
          การคืนเงินที่บันทึกไว้แล้วจะไม่ถูกลบ ระบบคิดยอดค้างใหม่ให้เท่านั้น
        </p>
        <ul className="mt-4">
          {(changeReview ?? []).map((change) => (
            <li key={change.memberId} className="flex items-baseline justify-between border-b border-rule py-2">
              <span className="text-[15px]">{change.name}</span>
              <span className="flex items-baseline gap-3">
                <Amount value={change.before} size="sm" tone="muted" />
                <span className="text-ink-faint">→</span>
                <Amount value={change.after} size="md" sign />
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="btn-primary mt-5 w-full" onClick={commit}>
          บันทึกการแก้ไข
        </button>
      </Sheet>
    </div>
  );
}

// ── ขั้น 1: รายการ ────────────────────────────────────────────────────────

/**
 * ของที่ใช้น้อย พับเก็บไว้แต่ยังเห็นค่าปัจจุบันบนหัว
 * เปิดให้เองเมื่อมีเรื่องที่ต้องกรอก คืออัตราแลกเปลี่ยนที่ยังไม่ครบ
 */
function BillDetails({
  bill,
  patch,
  tripId,
  onCurrency,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  tripId: string;
  onCurrency: (code: string | undefined, rate?: ExchangeRate) => void;
}) {
  const foreign = Boolean(bill.currency && bill.currency !== HOME_CURRENCY);
  const [open, setOpen] = useState(foreign && !isUsableRate(bill.exchangeRate));
  const summary = [
    formatDate(bill.date),
    CATEGORY_LABEL[bill.category],
    currencyOf(bill.currency).name,
    bill.photoIds?.length ? `${bill.photoIds.length} รูป` : null,
  ].filter(Boolean);

  return (
    <section className="card">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-[3.25rem] w-full items-center gap-2 px-4 text-left"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">วันที่ หมวด สกุลเงิน รูป</span>
          <span className="block truncate text-2xs text-ink-soft">{summary.join(' · ')}</span>
        </span>
        <Icon name="next" className={`text-ink-soft transition ${open ? 'rotate-90' : ''}`} />
      </button>

      {open && (
        <div className="space-y-5 px-4 pb-4">
          <TextField label="วันที่" value={bill.date} onChange={(date) => patch({ date })} type="date" />

          <div>
            <p className="label">หมวด</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  aria-pressed={bill.category === category}
                  className={`chip ${bill.category === category ? 'chip-on' : ''}`}
                  onClick={() => patch({ category: category as Category })}
                >
                  <Icon name={category} size={18} />
                  {CATEGORY_LABEL[category]}
                </button>
              ))}
            </div>
          </div>

          <CurrencyPicker bill={bill} patch={patch} tripId={tripId} onCurrency={onCurrency} />

          <div>
            <PhotoAttach
              label="รูปบิล"
              ids={bill.photoIds ?? []}
              onChange={(photoIds) => patch({ photoIds: photoIds.length > 0 ? photoIds : undefined })}
            />
            <p className="mt-1 text-2xs text-ink-soft">รูปอยู่ในเครื่องนี้เท่านั้น ไม่ได้ส่งไปไหน</p>
          </div>

          <TextField
            label="เลขที่บิล"
            value={bill.refNumber ?? ''}
            onChange={(refNumber) => patch({ refNumber: refNumber || undefined })}
            placeholder="ไม่ใส่ก็ได้"
          />
          <TextField
            label="หมายเหตุ"
            value={bill.note ?? ''}
            onChange={(note) => patch({ note: note || undefined })}
            placeholder="ไม่ใส่ก็ได้"
          />
        </div>
      )}
    </section>
  );
}

/**
 * เลือกสกุลเงินของบิล
 * ถ้าไม่ใช่บาท ต้องกรอกอัตราแลกเปลี่ยนด้วย ไม่งั้นบันทึกไม่ได้
 * เก็บอัตราเป็นคู่จำนวนเงินจริง (เช่น 1,000 เยน = 235.00 บาท) ไม่ใช่ทศนิยมลอยๆ
 * จะได้คำนวณกลับได้เป๊ะและกรอกตามที่เห็นบนป้ายได้เลย
 */
function CurrencyPicker({
  bill,
  patch,
  tripId,
  onCurrency,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  tripId: string;
  onCurrency: (code: string | undefined, rate?: ExchangeRate) => void;
}) {
  const code = bill.currency ?? HOME_CURRENCY;
  const foreign = code !== HOME_CURRENCY;
  const rate: ExchangeRate = bill.exchangeRate ?? { from: 0, to: 0 };

  // ตารางอัตราอ้างอิงที่แถมมากับแอป ไม่มีก็แค่ไม่มีปุ่มช่วยกรอก กรอกเองได้เหมือนเดิม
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

  const suggestion = foreign ? lookupRate(table, code, bill.date) : null;
  const alreadyUsed =
    suggestion &&
    bill.exchangeRate?.from === suggestion.rate.from &&
    bill.exchangeRate?.to === suggestion.rate.to;

  const trip = useTripStore((state) => state.trips[tripId]);

  /**
   * เปลี่ยนสกุลหรืออัตราในบิล ให้จำกลับไปที่ทริปด้วย
   * บิลถัดไปในทริปเดียวกันจะได้ไม่ต้องตั้งใหม่ และปิดแอปเปิดใหม่ก็ยังอยู่
   */
  const setCurrency = (next: string) => {
    if (next === HOME_CURRENCY) {
      onCurrency(undefined);
      useTripStore.getState().setTripCurrency(tripId, undefined);
      return;
    }
    if (next === code) return;
    // ใช้อัตราที่ทริปเคยจำไว้ของสกุลนั้นเท่านั้น ห้ามเอาอัตราของสกุลเดิมติดมา
    onCurrency(next, trip?.rates?.[next]);
    useTripStore.getState().setTripCurrency(tripId, next);
  };

  const setRate = (next: ExchangeRate) => {
    patch({ exchangeRate: next });
    if (code !== HOME_CURRENCY && next.from > 0 && next.to > 0) {
      useTripStore.getState().setTripRate(tripId, code, next);
    }
  };

  return (
    <div>
      <p className="label">สกุลเงินที่จ่าย</p>
      <div className="no-scrollbar -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1">
        {Object.values(CURRENCIES).map((currency) => (
          <button
            key={currency.code}
            type="button"
            aria-pressed={code === currency.code}
            className={`chip ${code === currency.code ? 'chip-on' : ''}`}
            onClick={() => setCurrency(currency.code)}
          >
            {currency.symbol} {currency.name}
          </button>
        ))}
      </div>

      {foreign && (
        <div className="mt-4 rule-dashed pt-3">
          <p className="text-[13px] font-medium">อัตราแลกเปลี่ยน</p>
          <p className="text-2xs text-ink-soft">
            กรอกตามที่เห็นบนป้ายได้เลย ระบบคิดหนี้เป็นบาทให้เอง
          </p>
          <div className="mt-2 flex items-end gap-2">
            <div className="flex-1">
              <MoneyInput
                value={rate.from || null}
                currency={code}
                ariaLabel={`จำนวน${currencyOf(code).name}`}
                onChange={(amount) => setRate({ ...rate, from: amount ?? 0 })}
              />
              <p className="mt-0.5 text-2xs text-ink-soft">{currencyOf(code).name}</p>
            </div>
            <span className="pb-3 text-ink-faint">=</span>
            <div className="flex-1">
              <MoneyInput
                value={rate.to || null}
                ariaLabel="จำนวนบาท"
                onChange={(amount) => setRate({ ...rate, to: amount ?? 0 })}
              />
              <p className="mt-0.5 text-2xs text-ink-soft">บาท</p>
            </div>
          </div>
          {suggestion && (
            <button
              type="button"
              className="link mt-2 flex-wrap text-left"
              disabled={Boolean(alreadyUsed)}
              onClick={() => setRate(suggestion.rate)}
            >
              {alreadyUsed ? (
                <span className="text-ink-soft">
                  ใช้อัตรา {table?.source || 'อ้างอิง'} ของวันที่ {formatDate(suggestion.usedDate)} อยู่
                  {suggestion.usedDate !== bill.date.slice(0, 10) && ' (วันทำการล่าสุดก่อนวันที่บิล)'}
                </span>
              ) : (
                <>
                  ใช้อัตรา {table?.source || 'อ้างอิง'}{' '}
                  {formatMoney(suggestion.rate.from, code)} {currencyOf(code).name} ={' '}
                  {formatMoney(suggestion.rate.to)} บาท
                  <span className="mt-0.5 block text-2xs text-ink-soft">
                    ของวันที่ {formatDate(suggestion.usedDate)}
                    {suggestion.usedDate !== bill.date.slice(0, 10) &&
                      ' — วันทำการล่าสุดก่อนวันที่บิล'}
                  </span>
                </>
              )}
            </button>
          )}

          {foreign && (
            <>
              <p className="mt-2 text-2xs text-ink-soft">
                ถ้ารูดบัตรหรือแลกเงินมาได้เรตอื่น ให้กรอกเรตที่โดนจริงทับลงไป
                ยอดหารจะได้ตรงกับเงินที่ออกจากกระเป๋าคนจ่าย
              </p>
              <Link to={`/trip/${tripId}/rate`} className="link">
                เปิดหน้าคิดอัตราแลกเปลี่ยน
              </Link>
            </>
          )}

          {!isUsableRate(bill.exchangeRate) && (
            <p className="note-warn mt-2">ยังกรอกอัตราแลกเปลี่ยนไม่ครบ บันทึกบิลไม่ได้</p>
          )}
        </div>
      )}
    </div>
  );
}

interface PendingItem {
  name: string;
  price: Money | null;
  quantity: number;
  /**
   * ใบเสร็จพิมพ์ยอดรวมของบรรทัด คนกรอกจึงอ่านเลขนั้นมาใส่เป็นปกติ
   * ตั้งต้นเป็น "รวม" จึงตรงกับสิ่งที่คนเห็นอยู่ตรงหน้ามากกว่า
   */
  mode: 'total' | 'unit';
}

const NO_PENDING: PendingItem = { name: '', price: null, quantity: 1, mode: 'total' };

function entryOf({ price, quantity, mode }: PendingItem) {
  if (price === null || price === 0) return null;
  return mode === 'total'
    ? splitLineTotal(price, quantity)
    : { unitPrice: price, quantity, merged: false };
}

function itemFromPending(pending: PendingItem, members: Member[]): LineItem | null {
  const entry = entryOf(pending);
  if (!entry) return null;
  return {
    id: newId('item-'),
    name: pending.name.trim() || 'รายการ',
    unitPrice: entry.unitPrice,
    quantity: entry.quantity,
    split: { mode: 'equal', memberIds: members.map((member) => member.id) },
  };
}

function StepItems({
  bill,
  patch,
  tripId,
  members,
  multiPayer,
  pending,
  setPending,
  onTotalTouched,
  onRestore,
  onCurrency,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  tripId: string;
  members: Member[];
  multiPayer: boolean;
  pending: PendingItem;
  setPending: (next: PendingItem) => void;
  onTotalTouched: () => void;
  onRestore: (item: LineItem, at: number) => void;
  onCurrency: (code: string | undefined, rate?: ExchangeRate) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const entry = entryOf(pending);
  const change = (changes: Partial<PendingItem>) => setPending({ ...pending, ...changes });

  const add = () => {
    const item = itemFromPending(pending, members);
    if (!item) return;
    patch({ items: [...bill.items, item] });
    setPending({ ...NO_PENDING, mode: pending.mode });
    nameRef.current?.focus();
  };

  const remove = (item: LineItem) => {
    const at = bill.items.findIndex((other) => other.id === item.id);
    patch({ items: bill.items.filter((other) => other.id !== item.id) });
    showToast(`ลบ ${item.name} แล้ว`, {
      label: 'เลิกทำ',
      run: () => onRestore(item, at),
    });
  };

  const subtotal = safeSum(bill.items.map(lineTotalOf));

  return (
    <>
      <ReceiptScanner bill={bill} members={members} patch={patch} onTotalTouched={onTotalTouched} />

      <section className="card p-4">
        <label className="block">
          <span className="label mb-1 block">ชื่อร้าน</span>
          <input
            className="field"
            value={bill.title}
            placeholder={bill.items.length > 0 ? fallbackTitle(bill) : 'เช่น ร้านส้มตำ'}
            {...noAutofill}
            onChange={(event) => patch({ title: event.target.value })}
          />
        </label>

        <div className="mt-4 flex items-baseline justify-between">
          <h2 className="label">รายการ</h2>
          {bill.items.length > 0 && (
            <span className="text-2xs text-ink-soft">แตะรายการเพื่อแก้</span>
          )}
        </div>
        {bill.items.length > 0 && (
          <ul>
            {bill.items.map((item) =>
              editingId === item.id ? (
                <ItemEditor
                  key={item.id}
                  item={item}
                  currency={bill.currency}
                  onChange={(changes) =>
                    patch({
                      items: bill.items.map((other) =>
                        other.id === item.id ? { ...other, ...changes } : other,
                      ),
                    })
                  }
                  onDone={() => setEditingId(null)}
                />
              ) : (
                <li key={item.id} className="flex items-center border-b border-rule">
                  <button
                    type="button"
                    className="flex min-h-[3rem] min-w-0 flex-1 items-center gap-2 py-2 text-left"
                    aria-label={`แก้ไข ${item.name}`}
                    onClick={() => setEditingId(item.id)}
                  >
                    <span className="min-w-0 flex-1 break-words text-[15px]">
                      {item.name}
                      {item.quantity > 1 && <span className="text-ink-soft"> ×{item.quantity}</span>}
                    </span>
                    <Amount value={lineTotalOf(item)} currency={bill.currency} className="font-medium" />
                  </button>
                  <button
                    type="button"
                    className="tap -mr-2 flex items-center justify-center text-ink-faint"
                    aria-label={`ลบ ${item.name}`}
                    onClick={() => remove(item)}
                  >
                    <Icon name="close" size={18} />
                  </button>
                </li>
              ),
            )}
            <li className="flex items-baseline justify-between pt-2">
              <span className="text-[14px] text-ink-soft">รวม {bill.items.length} รายการ</span>
              <Amount value={subtotal} size="lg" currency={bill.currency} />
            </li>
          </ul>
        )}

        <div className="mt-2 rounded-2xl bg-paper-sunk/60 p-2">
          <input
            ref={nameRef}
            className="field"
            value={pending.name}
            placeholder="ชื่อรายการ"
            aria-label="ชื่อรายการ"
            {...noAutofill}
            enterKeyHint="next"
            onChange={(event) => change({ name: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              priceRef.current?.focus();
            }}
          />
          {/* จำนวนมาก่อนราคา เพราะต้องรู้จำนวนก่อนถึงจะตีความราคาที่กรอกได้ */}
          <div className="mt-2 flex items-center gap-2">
            <div className="w-[4.5rem]">
              <QuantityInput
                value={pending.quantity}
                onChange={(quantity) => change({ quantity })}
                onEnter={() => priceRef.current?.focus()}
              />
            </div>
            <span className="text-[14px] text-ink-soft">ชิ้น</span>
            <div className="min-w-0 flex-1">
              <MoneyInput
                ref={priceRef}
                value={pending.price}
                currency={bill.currency}
                onChange={(price) => change({ price })}
                onEnter={add}
                ariaLabel={pending.mode === 'total' ? 'ราคารวม' : 'ราคาต่อชิ้น'}
              />
            </div>
            <button
              type="button"
              className="btn-primary !px-3"
              disabled={!entry}
              onClick={add}
              aria-label="เพิ่มรายการ"
            >
              <Icon name="plus" />
            </button>
          </div>

          {/* ชิ้นเดียวสองโหมดให้ผลเหมือนกัน ตัวเลือกจึงโผล่เฉพาะตอนมีหลายชิ้น */}
          {pending.quantity > 1 && (
            <div className="mt-2">
              <div className="flex gap-2">
                {(['total', 'unit'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={pending.mode === mode}
                    className={`chip ${pending.mode === mode ? 'chip-on' : ''}`}
                    onClick={() => change({ mode })}
                  >
                    {mode === 'total' ? 'ราคารวม' : 'ราคาต่อชิ้น'}
                  </button>
                ))}
              </div>
              {entry && (
                <p className="mt-1.5 px-1 text-2xs text-ink-soft">
                  {entry.merged
                    ? `${formatMoney(pending.price ?? 0, bill.currency)} ÷ ${pending.quantity} ไม่ลงตัว จะบันทึกเป็นรายการเดียว แบ่งรายชิ้นไม่ได้`
                    : `${formatMoney(entry.unitPrice, bill.currency)} × ${entry.quantity} = ${formatMoney(entry.unitPrice * entry.quantity, bill.currency)}`}
                </p>
              )}
            </div>
          )}
        </div>

        {bill.items.length > 0 && !multiPayer && (
          <QuickPayer bill={bill} patch={patch} members={members} />
        )}
      </section>

      <BillDetails bill={bill} patch={patch} tripId={tripId} onCurrency={onCurrency} />
    </>
  );
}

/** ตัวเลขใหญ่ผิดปกติถูกแจ้งเป็นข้อความอยู่แล้ว ตรงนี้แค่ห้ามทำให้หน้าพัง */
function safeSum(amounts: Money[]): Money {
  try {
    return sumMoney(amounts);
  } catch {
    return 0;
  }
}

/**
 * แก้รายการในที่เดิม
 * ราคาที่กรอกคือยอดรวมของบรรทัดเสมอ แก้จำนวนจึงไม่ทำให้ยอดบิลเปลี่ยน
 * ตรงกับกรณีที่เจอบ่อยสุด คือตัวอ่านบิลได้ยอดถูกแต่จำนวนผิด
 */
function ItemEditor({
  item,
  currency,
  onChange,
  onDone,
}: {
  item: LineItem;
  currency?: string;
  onChange: (changes: Partial<LineItem>) => void;
  onDone: () => void;
}) {
  const [total, setTotal] = useState<Money>(lineTotalOf(item));
  const [quantity, setQuantity] = useState(item.quantity);
  const split = splitLineTotal(total, quantity);

  const update = (nextTotal: Money, nextQuantity: number) => {
    setTotal(nextTotal);
    setQuantity(nextQuantity);
    const next = splitLineTotal(nextTotal, nextQuantity);
    onChange({ unitPrice: next.unitPrice, quantity: next.quantity });
  };

  return (
    <li className="my-2 rounded-2xl border border-accent p-2">
      <input
        className="field"
        value={item.name}
        aria-label="แก้ชื่อรายการ"
        autoFocus
        {...noAutofill}
        onChange={(event) => onChange({ name: event.target.value })}
      />
      <div className="mt-2 flex items-center gap-2">
        <div className="w-[4.5rem]">
          <QuantityInput
            value={quantity}
            onChange={(value) => update(total, value)}
            ariaLabel="แก้จำนวน"
          />
        </div>
        <span className="text-[14px] text-ink-soft">ชิ้น</span>
        <div className="min-w-0 flex-1">
          <MoneyInput
            value={total}
            currency={currency}
            onChange={(amount) => update(amount ?? 0, quantity)}
            ariaLabel="แก้ราคารวม"
            onEnter={onDone}
          />
        </div>
        <button type="button" className="btn-primary !px-3" aria-label="แก้เสร็จแล้ว" onClick={onDone}>
          <Icon name="check" />
        </button>
      </div>
      <p className="mt-1.5 px-1 text-2xs text-ink-soft">
        {split.merged
          ? `ราคารวมหาร ${quantity} ไม่ลงตัว จะเก็บเป็นรายการเดียว`
          : quantity > 1
            ? `ราคารวม ตกชิ้นละ ${formatMoney(split.unitPrice, currency)}`
            : 'ราคารวมของรายการนี้'}
      </p>
    </li>
  );
}

/**
 * เลือกคนจ่ายตั้งแต่หน้ารายการ
 *
 * วัดการใช้งานจริงแล้วพบว่าบิลธรรมดาหนึ่งใบต้องแตะ 12 ครั้ง และ 5 ครั้งในนั้น
 * คือปุ่ม "ต่อไป" ล้วนๆ สามครั้งเป็นการเดินผ่านหน้าที่ไม่ได้แก้อะไรเลย
 * พอเลือกคนจ่ายได้ตรงนี้ บิลก็ครบเงื่อนไขบันทึกตั้งแต่หน้านี้ ปุ่ม "บันทึกเลย" จึงโผล่
 *
 * หน้า "ใครจ่าย" เดิมยังอยู่ครบสำหรับเคสจ่ายหลายคน ตรงนี้เป็นทางลัดของเคสที่พบบ่อยสุด
 */
function QuickPayer({
  bill,
  patch,
  members,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  members: Member[];
}) {
  const current = bill.payers.length === 1 ? bill.payers[0].memberId : null;

  return (
    <div className="mt-4 border-t border-rule pt-4">
      <h2 className="label">ใครจ่ายเงินให้ร้าน</h2>
      <div className="mt-2 flex flex-wrap gap-2">
        {members.map((member) => {
          const active = current === member.id;
          return (
            <button
              key={member.id}
              type="button"
              aria-pressed={active}
              className={`chip ${active ? 'chip-on' : ''}`}
              onClick={() =>
                patch({
                  payers: active ? [] : [{ memberId: member.id, amount: bill.statedTotal }],
                })
              }
            >
              <Avatar member={member} size={24} />
              {member.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── ขั้น 2: หารกัน ───────────────────────────────────────────────────────────────

function StepAssign({
  bill,
  patch,
  members,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  members: Member[];
}) {
  const setSplit = (itemId: string, split: Split) => {
    patch({
      items: bill.items.map((item) => (item.id === itemId ? { ...item, split } : item)),
    });
  };

  if (bill.items.length === 0) {
    return (
      <p className="card p-6 text-center text-[14px] text-ink-soft">
        ยังไม่มีรายการ กลับไปขั้นแรกเพื่อเพิ่มก่อน
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <h2 className="px-1 pt-2 text-[16px] font-semibold">ใครกินอะไร</h2>
      {bill.items.map((item) => (
        <ItemAssign
          key={item.id}
          item={item}
          members={members}
          currency={bill.currency}
          onChange={(split) => setSplit(item.id, split)}
        />
      ))}

      <AssignRunningTotal bill={bill} members={members} />
    </div>
  );
}

/**
 * สรุปรายคนระหว่างทาง คิดจากเฉพาะรายการที่ระบุครบแล้ว
 *
 * เดิมต้องระบุให้ครบทุกรายการก่อนถึงจะเห็นตัวเลขอะไรเลย บิลยาวๆ อย่าง 11 รายการ
 * จึงกรอกไปลุ้นไป ไม่รู้ว่าที่ทำมาถูกไหมจนถึงหน้าสุดท้าย
 * ตรงนี้ไม่ใช่ยอดสุดท้าย และบอกชัดว่ายังเหลืออีกกี่รายการ
 */
function AssignRunningTotal({ bill, members }: { bill: Bill; members: Member[] }) {
  const { breakdown, pending } = useMemo(() => splitAssignedItems(bill.items), [bill.items]);
  const shares = breakdown.subtotalByMember;
  const assigned = bill.items.length - pending.length;

  if (assigned === 0) return null;

  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between">
        <p className="label">
          {pending.length === 0 ? 'สรุปรายคน' : 'สรุปเท่าที่ระบุแล้ว'}
        </p>
        <p className="text-2xs text-ink-soft">
          ระบุแล้ว {assigned}/{bill.items.length} รายการ
        </p>
      </div>

      <ul className="mt-1">
        {members.map((member) => (
          <li key={member.id} className="flex items-center gap-2 border-b border-rule py-2">
            <Avatar member={member} size={24} dimmed={!shares[member.id]} />
            <span className="min-w-0 flex-1 truncate text-[15px]">{member.name}</span>
            <Amount value={shares[member.id] ?? 0} size="md" currency={bill.currency} />
          </li>
        ))}
        <li className="rule-dashed mt-1 flex items-baseline justify-between pt-2">
          <span className="text-[13px] text-ink-soft">รวมรายการที่ระบุแล้ว</span>
          <Amount value={breakdown.subtotal} size="lg" currency={bill.currency} />
        </li>
      </ul>

      {pending.length > 0 && (
        <p className="mt-2 text-2xs text-ink-soft">
          ยังเหลืออีก {pending.length} รายการที่ยังระบุไม่ครบ ยอดนี้จึงยังไม่ใช่ยอดสุดท้าย
          และยังไม่รวมค่าบริการกับ VAT
        </p>
      )}
    </div>
  );
}

function ItemAssign({
  item,
  members,
  currency,
  onChange,
}: {
  item: LineItem;
  members: Member[];
  currency?: string;
  onChange: (split: Split) => void;
}) {
  const selected = new Set(selectedIds(item.split));
  const byUnitMode = item.split.mode === 'byUnit';
  const byRatioMode = item.split.mode === 'byRatio';
  const units = item.split.mode === 'byUnit' ? item.split.units : {};
  const ratios = item.split.mode === 'byRatio' ? item.split.ratios : {};
  const assigned = Object.values(units).reduce((total, value) => total + value, 0);
  const everyone = members.map((member) => member.id);
  /**
   * กลับไปหารเท่า ต้องเอาทุกคนที่เกี่ยวข้อง ไม่ใช่เฉพาะคนที่มีชิ้นอยู่ตอนนี้
   * โหมดแบ่งชิ้นเริ่มจากศูนย์ทุกคน เพราะแจกให้ก่อนแล้วจะดูเหมือนแบ่งเสร็จทั้งที่ยังไม่ได้เลือก
   */
  const backToEqual = (parts: Record<string, number>) => {
    const ids = Object.keys(parts).filter((id) => everyone.includes(id));
    onChange({ mode: 'equal', memberIds: ids.length > 0 ? ids : everyone });
  };

  const toggle = (memberId: string) => {
    if (item.split.mode === 'byUnit') {
      const had = (units[memberId] ?? 0) > 0;
      // แจกครบแล้ว แตะคนเพิ่มจะกลายเป็น 6 จาก 5 ชิ้น
      if (!had && assigned >= item.quantity) {
        showToast('แบ่งครบทุกชิ้นแล้ว ลดของคนอื่นก่อน');
        return;
      }
      const next = { ...units, [memberId]: had ? 0 : 1 };
      onChange({ mode: 'byUnit', units: next });
      return;
    }
    if (item.split.mode === 'byRatio') {
      const next = { ...ratios, [memberId]: (ratios[memberId] ?? 0) > 0 ? 0 : 1 };
      onChange({ mode: 'byRatio', ratios: next });
      return;
    }
    const next = new Set(selected);
    if (next.has(memberId)) next.delete(memberId);
    else next.add(memberId);
    const ids = [...next];
    if (ids.length === 1) onChange({ mode: 'personal', memberId: ids[0] });
    else onChange({ mode: 'equal', memberIds: ids });
  };

  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 flex-1 break-words text-[15px] font-medium">
          {item.name}
          {item.quantity > 1 && <span className="text-ink-faint"> ×{item.quantity}</span>}
        </span>
        <Amount value={lineTotalOf(item)} size="md" currency={currency} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {members.map((member) => {
          const on = byUnitMode
            ? (units[member.id] ?? 0) > 0
            : byRatioMode
              ? (ratios[member.id] ?? 0) > 0
              : selected.has(member.id);
          return (
            <span key={member.id} className="inline-flex items-center gap-1">
              <button
                type="button"
                aria-pressed={on}
                className={`chip ${on ? 'chip-on' : ''}`}
                onClick={() => toggle(member.id)}
              >
                <Avatar member={member} size={24} dimmed={!on} />
                {member.name}
              </button>
              {byUnitMode && on && (
                <Stepper
                  value={units[member.id] ?? 0}
                  max={item.quantity - assigned + (units[member.id] ?? 0)}
                  onChange={(value) => onChange({ mode: 'byUnit', units: { ...units, [member.id]: value } })}
                />
              )}
              {byRatioMode && on && (
                <Stepper
                  value={ratios[member.id] ?? 0}
                  onChange={(value) => onChange({ mode: 'byRatio', ratios: { ...ratios, [member.id]: value } })}
                />
              )}
            </span>
          );
        })}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <button
          type="button"
          className="link"
          onClick={() => onChange({ mode: 'equal', memberIds: members.map((member) => member.id) })}
        >
          ทุกคน
        </button>
        <button
          type="button"
          aria-pressed={item.split.mode === 'excluded'}
          className="link"
          onClick={() =>
            onChange(
              item.split.mode === 'excluded'
                ? { mode: 'equal', memberIds: members.map((member) => member.id) }
                : { mode: 'excluded' },
            )
          }
        >
          {item.split.mode === 'excluded' ? 'คิดเงินตามปกติ' : 'ไม่คิดเงิน'}
        </button>
        {item.quantity > 1 && !byRatioMode && (
          <button
            type="button"
            className="link"
            onClick={() =>
              byUnitMode
                ? backToEqual(units)
                : onChange({
                    mode: 'byUnit',
                    units: Object.fromEntries((selected.size ? [...selected] : everyone).map((id) => [id, 0])),
                  })
            }
          >
            {byUnitMode ? 'กลับไปหารเท่า' : 'แบ่งเป็นชิ้น'}
          </button>
        )}
        {!byUnitMode && (
          <button
            type="button"
            className="link"
            onClick={() =>
              byRatioMode
                ? backToEqual(ratios)
                : onChange({
                    mode: 'byRatio',
                    ratios: Object.fromEntries((selected.size ? [...selected] : everyone).map((id) => [id, 1])),
                  })
            }
          >
            {byRatioMode ? 'กลับไปหารเท่า' : 'แบ่งไม่เท่ากัน'}
          </button>
        )}
      </div>

      <p className="mt-1.5 text-2xs text-ink-soft">
        {describeSplit(item, members, assigned, currency)}
      </p>
    </div>
  );
}

function selectedIds(split: Split): string[] {
  switch (split.mode) {
    case 'personal':
      return [split.memberId];
    case 'equal':
      return split.memberIds;
    case 'byUnit':
      return Object.keys(split.units).filter((id) => split.units[id] > 0);
    case 'byRatio':
      return Object.keys(split.ratios).filter((id) => split.ratios[id] > 0);
    case 'excluded':
      return [];
  }
}

function describeSplit(
  item: LineItem,
  members: Member[],
  assigned: number,
  currency?: string,
): string {
  const nameOf = (id: string) => members.find((member) => member.id === id)?.name ?? '?';
  switch (item.split.mode) {
    case 'excluded':
      return 'ของแถม ไม่คิดเงินใคร';
    case 'personal':
      return `ของ ${nameOf(item.split.memberId)} คนเดียว`;
    case 'equal':
      return item.split.memberIds.length === 0
        ? 'ยังไม่ได้เลือกว่าใครกิน'
        : `หารเท่ากัน ${item.split.memberIds.length} คน คนละ ${formatMoney(
            Math.floor(lineTotalOf(item) / item.split.memberIds.length),
            currency,
          )} โดยประมาณ`;
    case 'byUnit':
      return assigned === item.quantity
        ? `ระบุครบ ${item.quantity} ชิ้นแล้ว`
        : `ระบุไปแล้ว ${assigned} จาก ${item.quantity} ชิ้น`;
    case 'byRatio': {
      const weights = Object.entries(item.split.ratios).filter(([, weight]) => weight > 0);
      if (weights.length === 0) return 'ยังไม่ได้เลือกว่าใครกิน';
      return `แบ่งตามสัดส่วน ${weights.map(([id, weight]) => `${nameOf(id)} ${weight}`).join(' : ')}`;
    }
  }
}

// ── ขั้น 3: ตรวจยอด ───────────────────────────────────────────────────────

function StepFees({
  bill,
  patch,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-[16px] font-semibold">ส่วนลดและค่าธรรมเนียม</h2>
      <AdjustmentField
        label="ส่วนลด"
        value={bill.discount}
        currency={bill.currency}
        onChange={(discount) => patch({ discount })}
      />
      <AdjustmentField
        label="ค่าบริการ"
        value={bill.serviceCharge}
        currency={bill.currency}
        onChange={(serviceCharge) => patch({ serviceCharge })}
      />
      <AdjustmentField
        label="VAT"
        value={bill.vat}
        currency={bill.currency}
        onChange={(vat) => patch({ vat })}
      />
    </div>
  );
}

function AdjustmentField({
  label,
  value,
  currency,
  onChange,
}: {
  label: string;
  value: Adjustment;
  currency?: string;
  onChange: (value: Adjustment) => void;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-20 text-[15px]">{label}</span>
        <div role="group" aria-label={label} className="flex gap-1 rounded-xl bg-paper-sunk p-1">
          {(['none', 'percent', 'amount'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={value.mode === mode}
              className={`min-h-touch min-w-touch rounded-lg px-3 text-[14px] ${
                value.mode === mode ? 'bg-paper font-semibold text-accent shadow-sm' : 'text-ink-soft'
              }`}
              // 10% กับ 10 บาทเก็บคนละหน่วย ย้ายเลขข้ามไปตรงๆ จะกลายเป็น 0.10 บาท
              onClick={() => mode !== value.mode && onChange({ ...value, mode, value: 0 })}
            >
              {mode === 'none' ? 'ไม่มี' : mode === 'percent' ? '%' : currencyOf(currency).name}
            </button>
          ))}
        </div>
        {value.mode !== 'none' && (
          <div className="min-w-[5.5rem] flex-1">
            {value.mode === 'percent' ? (
              <PercentInput
                value={value.value}
                ariaLabel={`${label} เป็นเปอร์เซ็นต์`}
                onChange={(percent) => onChange({ ...value, value: percent })}
              />
            ) : (
              <MoneyInput
                value={value.value || null}
                currency={currency}
                onChange={(amount) => onChange({ ...value, value: amount ?? 0 })}
                ariaLabel={`${label} เป็นจำนวนเงิน`}
              />
            )}
          </div>
        )}
      </div>
      {value.mode !== 'none' && (
        <label className="flex min-h-touch items-center gap-2 text-[14px] text-ink-soft">
          <input
            type="checkbox"
            className="h-5 w-5 accent-accent"
            checked={value.included}
            onChange={(event) => onChange({ ...value, included: event.target.checked })}
          />
          รวมในราคาแล้ว ไม่ต้องคิดเพิ่ม
        </label>
      )}
    </div>
  );
}

function StatedTotalField({
  bill,
  patch,
  computedTotal,
  onTotalTouched,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  computedTotal: Money;
  onTotalTouched: () => void;
}) {
  const difference = bill.statedTotal - computedTotal;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[16px] font-semibold">ยอดสุทธิบนบิล</h2>
        <span className="text-2xs text-ink-soft">
          คำนวณได้ {formatMoney(computedTotal, bill.currency)}
        </span>
      </div>
      <MoneyInput
        value={bill.statedTotal || null}
        currency={bill.currency}
        onChange={(amount) => {
          onTotalTouched();
          patch({ statedTotal: amount ?? 0 });
        }}
        className="text-xl font-semibold"
        ariaLabel="ยอดสุทธิบนบิล"
      />
      {difference !== 0 && (
        <p className="mt-1 text-2xs text-owed">
          ต่างจากที่คำนวณได้ {formatMoney(Math.abs(difference), bill.currency)}
        </p>
      )}
      {difference !== 0 && computedTotal > 0 && (
        <button type="button" className="link" onClick={() => patch({ statedTotal: computedTotal })}>
          ใช้ยอดที่คำนวณได้ {formatMoney(computedTotal, bill.currency)}
        </button>
      )}

      <ScanAmount
        photoIds={bill.photoIds ?? []}
        currency={bill.currency}
        hint="อ่านยอดจากรูปบิล"
        onPick={(amount) => {
          onTotalTouched();
          patch({ statedTotal: amount });
        }}
      />
    </div>
  );
}

// ── ผู้จ่ายและคนเลี้ยง ───────────────────────────────────────────────────────────────

function StepPayers({
  bill,
  patch,
  members,
  multi,
  setMulti,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  members: Member[];
  multi: boolean;
  setMulti: (value: boolean) => void;
}) {
  const paidTotal = safeSum(bill.payers.map((payer) => payer.amount));
  const remaining = bill.statedTotal - paidTotal;

  const setSingle = (memberId: string) => {
    patch({ payers: [{ memberId, amount: bill.statedTotal }] });
  };

  const setAmount = (memberId: string, amount: Money | null) => {
    const others = bill.payers.filter((payer) => payer.memberId !== memberId);
    patch({
      payers: amount === null || amount === 0 ? others : [...others, { memberId, amount }],
    });
  };

  const treater = members.find((member) => member.id === bill.treatedBy);
  const payerNames = bill.payers
    .filter((payer) => payer.memberId !== bill.treatedBy && payer.amount > 0)
    .map((payer) => members.find((member) => member.id === payer.memberId)?.name ?? '?');

  return (
    <div>
      {treater && payerNames.length > 0 && (
        <div className="note mb-4">
          <p className="text-[13px] text-ink-soft">
            {`${payerNames.join(' และ ')}สำรองจ่ายให้ก่อน ${treater.name}จะติดเงินคนที่สำรองจ่ายตามที่แต่ละคนออกไป`}
          </p>
          {/*
            ยอดจ่ายหลายคนที่พิมพ์มากับมือ แอปจะไม่ทับให้เอง แต่ถ้าที่จริง
            คนเลี้ยงควักเองคนเดียว กดตรงนี้ทีเดียวจบ
          */}
          <button
            type="button"
            className="link text-left"
            onClick={() => {
              setMulti(false);
              patch({ payers: [{ memberId: treater.id, amount: bill.statedTotal }] });
            }}
          >
            ที่จริง{treater.name}ควักเองคนเดียว
          </button>
        </div>
      )}

      {!multi ? (
        <>
          <h2 className="text-[16px] font-semibold">ใครจ่ายเงินให้ร้าน</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {members.map((member) => {
              const active = bill.payers.length === 1 && bill.payers[0].memberId === member.id;
              return (
                <button
                  key={member.id}
                  type="button"
                  aria-pressed={active}
                  className={`chip ${active ? 'chip-on' : ''}`}
                  onClick={() => setSingle(member.id)}
                >
                  <Avatar member={member} size={24} />
                  {member.name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="link mt-1"
            onClick={() => setMulti(true)}
          >
            ช่วยกันจ่ายหลายคน
          </button>
        </>
      ) : (
        <>
          <div className="flex items-baseline justify-between">
            <h2 className="text-[16px] font-semibold">ใครจ่ายเท่าไร</h2>
            <button type="button" className="link" onClick={() => {
                setMulti(false);
                // เหลือคนที่จ่ายมากสุดคนเดียว ไม่งั้นรายชื่อเดิมค้างอยู่โดยมองไม่เห็น
                const main = [...bill.payers].sort((a, b) => b.amount - a.amount)[0];
                patch({ payers: main ? [{ memberId: main.memberId, amount: bill.statedTotal }] : [] });
              }}
            >
              จ่ายคนเดียว
            </button>
          </div>
          <ul className="mt-2">
            {members.map((member) => {
              const payer = bill.payers.find((entry) => entry.memberId === member.id);
              return (
                <li key={member.id} className="flex items-center gap-3 border-b border-rule py-1.5">
                  <Avatar member={member} size={30} dimmed={!payer} />
                  <span className="flex-1 truncate text-[15px]">{member.name}</span>
                  <span className="w-28">
                    <MoneyInput
                      value={payer?.amount ?? null}
                      currency={bill.currency}
                      onChange={(amount) => setAmount(member.id, amount)}
                      ariaLabel={`จำนวนที่ ${member.name} จ่าย`}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="rule-dashed mt-3 flex items-baseline justify-between pt-2">
            <span className="text-[13px] text-ink-soft">
              {remaining === 0 ? 'ระบุครบแล้ว' : remaining > 0 ? 'ยังไม่ได้ระบุอีก' : 'เกินมา'}
            </span>
            <Amount
              value={Math.abs(remaining)}
              size="lg"
              currency={bill.currency}
              tone={remaining === 0 ? 'settled' : 'owed'}
            />
          </div>
        </>
      )}

      <TreatPicker bill={bill} patch={patch} members={members} />
    </div>
  );
}

/**
 * เลือกคนเลี้ยง — วางไว้เหนือช่องผู้จ่าย เพราะมันเปลี่ยนความหมายของทั้งบิล
 *
 * ไม่แตะ payers ถ้าผู้ใช้เลือกคนจ่ายไว้แล้ว "คนเลี้ยง" กับ "คนควักเงิน" คนละเรื่องกัน
 * เดาให้เฉพาะตอนที่ยังไม่ได้เลือกใคร ซึ่งเป็นเคสที่พบบ่อยสุด
 */
function TreatPicker({
  bill,
  patch,
  members,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  members: Member[];
}) {
  const [wheelOpen, setWheelOpen] = useState(false);
  const bills = useTripStore((state) => selectTripBills(state, bill.tripId));
  const treater = members.find((member) => member.id === bill.treatedBy);

  const setTreat = (memberId: string | undefined) => {
    if (!memberId) {
      patch({ treatedBy: undefined });
      return;
    }
    const payers = payersAfterTreat(bill, memberId);
    patch(payers ? { treatedBy: memberId, payers } : { treatedBy: memberId });
  };

  const pickWinner = (winner: { id: string; name: string; guest?: boolean }) => {
    const memberId = winner.guest
      ? useTripStore.getState().addMember(bill.tripId, winner.name)
      : winner.id;
    setTreat(memberId);
    setWheelOpen(false);
  };

  return (
    <div className="mt-4 border-t border-rule pt-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-semibold">มีใครเลี้ยงไหม</h2>
        <button type="button" className="link" onClick={() => setWheelOpen(true)}>
          <Icon name="wheel" size={18} />
          สุ่มคนเลี้ยง
        </button>
      </div>

      <div className="mt-1 flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={!bill.treatedBy}
          className={`chip ${bill.treatedBy ? '' : 'chip-on'}`}
          onClick={() => setTreat(undefined)}
        >
          หารกันปกติ
        </button>
        {members.map((member) => {
          const active = bill.treatedBy === member.id;
          return (
            <button
              key={member.id}
              type="button"
              aria-pressed={active}
              className={`chip ${active ? 'chip-on' : ''}`}
              onClick={() => setTreat(active ? undefined : member.id)}
            >
              {member.name}เลี้ยง
            </button>
          );
        })}
      </div>

      {treater && (
        <p className="note mt-3">
          {treater.name}รับผิดชอบทั้งบิล คนอื่นไม่ต้องจ่ายสักบาท
          <span className="mt-0.5 block text-2xs text-ink-soft">
            ยังเก็บไว้ว่าใครกินอะไร ดูได้ในหน้าบิล
          </span>
        </p>
      )}

      <Sheet open={wheelOpen} title="กงล้อแห่งโชคชะตา" onClose={() => setWheelOpen(false)}>
        <WheelOfFate
          members={members}
          bills={bills}
          footer={(winner) => (
            <button type="button" className="btn-quiet mt-3 w-full" onClick={() => pickWinner(winner)}>
              {winner.guest
                ? `เพิ่ม ${winner.name} เข้าทริปแล้วให้เลี้ยงบิลนี้`
                : `ให้ ${winner.name} เลี้ยงบิลนี้`}
            </button>
          )}
        />
      </Sheet>
    </div>
  );
}

// ── สรุปก่อนบันทึก ───────────────────────────────────────────────────────────────

function StepReview({
  bill,
  patch,
  members,
  validation,
  onTotalTouched,
}: {
  bill: Bill;
  patch: (changes: Partial<Bill>) => void;
  members: Member[];
  validation: ReturnType<typeof validateBill>;
  onTotalTouched: () => void;
}) {
  const { computation } = validation;
  // ต้องใช้ยอดในสกุลของบิล ไม่ใช่ยอดที่แปลงเป็นบาทแล้ว ไม่งั้นจะเอาสตางค์มาแสดงเป็นเยน
  const shares = computation.localShares;
  const nameOf = (id: string) => members.find((member) => member.id === id)?.name ?? id;
  const mismatch = computation.issues.find((issue) => issue.code === 'totalMismatch');
  const foreign = (bill.currency ?? HOME_CURRENCY) !== HOME_CURRENCY;

  const treaterName = bill.treatedBy ? nameOf(bill.treatedBy) : undefined;

  return (
    <div>
      {treaterName && (
        <p className="note mb-4">
          {treaterName}เลี้ยงบิลนี้ทั้งใบ ยอดของคนอื่นจึงเป็น 0
        </p>
      )}

      <div>
        <StatedTotalField
          bill={bill}
          patch={patch}
          computedTotal={computation.audit.computedTotal}
          onTotalTouched={onTotalTouched}
        />
      </div>

      {/* แถบสถานะการตรวจสอบยอด */}
      <div role="status" className={`mt-3 ${validation.canSave ? 'note' : 'note-warn'}`}>
        {validation.canSave ? (
          <p>
            <span className="font-medium text-settled">
              {bill.acceptedAmount !== undefined && computation.audit.difference !== 0
                ? `ยอมรับส่วนต่าง ${formatMoney(computation.audit.difference, bill.currency)} ไว้แล้ว`
                : 'ยอดตรงกับบิลแล้ว'}
            </span>
            {computation.status === 'rounded' && computation.audit.roundingAppliedTo && (
              <span className="mt-0.5 block text-2xs text-ink-soft">
                ปรับเศษ {formatMoney(computation.audit.difference, bill.currency)} ให้{' '}
                {nameOf(computation.audit.roundingAppliedTo)}
              </span>
            )}
          </p>
        ) : (
          <>
            <ul className="space-y-1">
              {validation.errors.map((issue, index) => (
                <li key={index} className="text-[14px]">
                  {issue.message}
                </li>
              ))}
            </ul>
            {mismatch && (
              <button type="button" className="btn-quiet mt-3 w-full" onClick={() =>
                  patch({
                    acceptedDifference: true,
                    acceptedAmount: mismatch.detail?.difference ?? 0,
                  })
                }
              >
                ยอมรับส่วนต่าง{' '}
                {formatMoney(Math.abs(mismatch.detail?.difference ?? 0), bill.currency)}
              </button>
            )}
          </>
        )}
      </div>


      <h2 className="mt-6 text-[16px] font-semibold">แต่ละคนรับผิดชอบ</h2>
      <ul>
        {Object.keys(shares)
          .sort((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1))
          .map((memberId) => {
            const member = members.find((entry) => entry.id === memberId);
            return (
              <li key={memberId} className="flex items-center gap-2 border-b border-rule py-2.5">
                {member && <Avatar member={member} size={26} />}
                <span className="min-w-0 flex-1 truncate text-[15px]">{nameOf(memberId)}</span>
                <span className="text-right">
                  <Amount value={shares[memberId]} size="md" currency={bill.currency} />
                  {foreign && (
                    <span className="mt-0.5 block text-2xs text-ink-soft">
                      {formatMoney(computation.shares[memberId] ?? 0)} บาท
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        <li className="rule-dashed mt-1 flex items-baseline justify-between pt-2">
          <span className="text-[13px] text-ink-soft">รวมรายคน</span>
          <span className="text-right">
            <Amount value={sumShares(shares)} size="lg" currency={bill.currency} />
            {foreign && (
              <span className="mt-0.5 block text-2xs text-ink-soft">
                {formatMoney(computation.homeTotal)} บาท
              </span>
            )}
          </span>
        </li>
      </ul>

      <details className="mt-6">
        <summary className="link cursor-pointer">ตัวเลขมาจากไหน</summary>
        <ul className="mt-2">
          {computation.audit.steps.map((auditStep, index) => (
            <li key={`${auditStep.key}-${index}`} className="flex items-baseline justify-between py-1">
              <span className="text-[13px] text-ink-soft">
                {auditStep.label}
                {auditStep.note && <span className="block text-2xs text-ink-soft">{auditStep.note}</span>}
              </span>
              <Amount
                value={auditStep.amount}
                size="sm"
                currency={bill.currency}
                sign={auditStep.key !== 'items'}
              />
            </li>
          ))}
        </ul>
      </details>

      {validation.warnings.length > 0 && (
        <ul className="mt-3 space-y-1">
          {validation.warnings.map((issue, index) => (
            <li key={index} className="text-2xs text-ink-soft">
              {issue.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── การแก้บิลหลังมีคนจ่ายแล้ว ────────────────────────────────────────────

interface MemberChange {
  memberId: string;
  name: string;
  before: Money;
  after: Money;
}

function balanceChanges(tripId: string, nextBill: Bill, members: Member[]): MemberChange[] {
  const state = useTripStore.getState();
  const bills = selectTripBills(state, tripId);
  const settlements = selectTripSettlements(state, tripId);
  const waivers = selectTripWaivers(state, tripId);

  const safeCompute = (list: Bill[]) => {
    try {
      return computeOutstanding({ members, bills: list, settlements, waivers }).balances;
    } catch {
      return {} as Record<string, Money>;
    }
  };

  const before = safeCompute(bills);
  const after = safeCompute(bills.map((entry) => (entry.id === nextBill.id ? nextBill : entry)));

  return members
    .map((member) => ({
      memberId: member.id,
      name: member.name,
      before: before[member.id] ?? 0,
      after: after[member.id] ?? 0,
    }))
    .filter((change) => change.before !== change.after);
}
