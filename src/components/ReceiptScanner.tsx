import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../core/currency';
import type { Adjustment, Bill, LineItem, Member } from '../core/types';
import { canUseCamera } from '../lib/camera';
import { FULL_CROP, isFullCrop, type CropRect } from '../lib/crop';
import { compressImage, suggestCrop } from '../lib/image';
import { MIN_CONFIDENCE, withNumberRole, withQuantity, type NumberRole, type ParsedReceipt } from '../lib/receipt';
import { newId } from '../store/ids';
import { loadPhoto, savePhoto } from '../store/photos';
import { CameraView } from './CameraView';
import { CropBox } from './CropBox';
import { Icon } from './Icon';
import { PhotoPicker } from './PhotoAttach';
import { Sheet } from './Sheet';

/**
 * ReceiptScanner — แกะชื่อร้านและรายการจากรูปใบเสร็จ
 *
 * ทุกอย่างมาพร้อมช่องติ๊ก ไม่มีอะไรถูกใส่ลงบิลจนกว่าจะกดยืนยัน
 * OCR บนรูปถ่ายใบเสร็จผิดได้ตลอด โดยเฉพาะกระดาษความร้อนที่ยับหรือถ่ายเอียง
 * ให้เลือกเองว่าจะเอาอันไหนแล้วไปแก้ต่อ เร็วกว่าพิมพ์ใหม่หมดอยู่ดี
 */
export function ReceiptScanner({
  bill,
  members,
  patch,
  onTotalTouched,
}: {
  bill: Bill;
  members: Member[];
  patch: (changes: Partial<Bill>) => void;
  onTotalTouched: () => void;
}) {
  const photoIds = bill.photoIds ?? [];
  const [open, setOpen] = useState(false);
  const [camera, setCamera] = useState(false);
  const [picked, setPicked] = useState(photoIds[0]);
  const [working, setWorking] = useState(false);
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [useName, setUseName] = useState(true);
  /** อ่านซ้ำแล้วต่อท้าย ทุกจานจะซ้ำสองเท่า จึงแทนที่เป็นค่าตั้งต้น */
  const [replace, setReplace] = useState(true);
  const [useFees, setUseFees] = useState(true);
  const [crop, setCrop] = useState<CropRect>(FULL_CROP);
  const [cropping, setCropping] = useState(false);
  const [adding, setAdding] = useState(false);
  const nativeRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  /** นับรอบการอ่าน ผลของรูปเก่าที่เพิ่งเสร็จต้องไม่มาทับรูปที่เพิ่งเลือก */
  const run = useRef(0);
  const latestPhotos = useRef(photoIds);
  latestPhotos.current = photoIds;

  useEffect(
    () => () => {
      run.current += 1;
    },
    [],
  );

  const scan = async (photoId: string, area: CropRect) => {
    const mine = ++run.current;
    setWorking(true);
    setError(null);
    setParsed(null);
    try {
      const { readReceipt } = await import('../lib/ocr');
      const blob = await loadPhoto(photoId);
      if (!blob) throw new Error('missing');
      const found = await readReceipt(blob, area);
      if (mine !== run.current) return;
      setParsed(found);
      // ชื่อที่พิมพ์เองไว้แล้ว ห้ามทับโดยไม่ถาม
      setUseName(!bill.title.trim());
      /**
       * ติ๊กให้ล่วงหน้าเฉพาะตอนที่รายการบวกกันแล้วตรงกับยอดบนใบเสร็จพอดี
       * ไม่ตรง = อ่านตกหรืออ่านเกินแน่ๆ ห้ามชวนให้กดยืนยันรัวๆ
       * หลักเดียวกับที่บิลบล็อกการบันทึกเมื่อยอดไม่ตรง แทนที่จะปัดเศษกลบ
       */
      const trusted = found.reconciled && found.confidence >= MIN_CONFIDENCE;
      setSkipped(trusted ? new Set() : new Set(found.items.map((_, index) => index)));
      if (found.items.length === 0) {
        setError('แกะรายการจากรูปนี้ไม่ออก ลองถ่ายใหม่ให้บิลเต็มกรอบ หรือพิมพ์เอง');
      }
    } catch (cause) {
      if (mine !== run.current) return;
      const message = cause instanceof Error ? cause.message : '';
      setError(
        message === 'missing'
          ? 'ไม่พบรูปนี้ในเครื่องแล้ว ลองถ่ายใหม่'
          : /fetch|network|load/i.test(message)
            ? 'โหลดตัวอ่านไม่สำเร็จ — ครั้งแรกต้องต่อเน็ตก่อน หลังจากนั้นใช้ออฟไลน์ได้'
            : 'อ่านรูปไม่สำเร็จ ลองใหม่อีกครั้งหรือพิมพ์เอง',
      );
    } finally {
      if (mine === run.current) setWorking(false);
    }
  };

  /**
   * เปิดแผ่น หาขอบกระดาษ แล้วอ่านต่อให้เลย คนถ่ายบิลมาก็เพื่อให้อ่าน
   *
   * การครอบคือสิ่งที่ทำให้อ่านแม่นขึ้นมากที่สุด วัดจากใบจริง: ทั้งรูปได้ความมั่นใจ 51
   * อ่านถูก 3 จาก 5 รายการ ครอบเฉพาะกระดาษได้ 88 และถูกครบ 5 จาก 5
   * กรอบที่หาให้เปิดดูและลากแก้ได้ เผื่อหาผิด
   */
  const start = async (photoId: string) => {
    const mine = ++run.current;
    setPicked(photoId);
    setCrop(FULL_CROP);
    setParsed(null);
    setError(null);
    setCropping(false);
    setWorking(true);
    setOpen(true);
    let area = FULL_CROP;
    try {
      const blob = await loadPhoto(photoId);
      area = (blob && (await suggestCrop(blob))) ?? FULL_CROP;
    } catch {
      // หาขอบไม่ได้ก็อ่านทั้งรูปตามเดิม ไม่ใช่เรื่องที่ต้องไปกวนผู้ใช้
    }
    if (mine !== run.current) return;
    setCrop(area);
    await scan(photoId, area);
  };

  const close = () => {
    run.current += 1;
    setWorking(false);
    setOpen(false);
  };

  const accept = async (file: Blob | undefined) => {
    if (!file) return;
    setCamera(false);
    setAdding(true);
    setError(null);
    try {
      const { blob } = await compressImage(file);
      const id = await savePhoto(blob);
      patch({ photoIds: [...latestPhotos.current, id] });
      void start(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'บันทึกรูปไม่สำเร็จ');
    } finally {
      setAdding(false);
      if (nativeRef.current) nativeRef.current.value = '';
      if (libraryRef.current) libraryRef.current.value = '';
    }
  };

  const shoot = () => {
    setError(null);
    if (canUseCamera()) setCamera(true);
    else nativeRef.current?.click();
  };

  const chosen = (parsed?.items ?? []).filter((_, index) => !skipped.has(index));

  const apply = () => {
    if (!parsed) return;
    const changes: Partial<Bill> = {};

    if (useName && parsed.shopName) changes.title = parsed.shopName;

    if (chosen.length > 0) {
      const memberIds = members.map((member) => member.id);
      const added: LineItem[] = chosen.map((entry) => ({
        id: newId('item-'),
        name: entry.name,
        unitPrice: entry.unitPrice,
        quantity: entry.quantity,
        split: { mode: 'equal', memberIds },
      }));
      changes.items = replace ? added : [...bill.items, ...added];
    }

    if (useFees) {
      // ใส่เป็นจำนวนเงินตรงๆ ไม่ใช่เปอร์เซ็นต์ เพราะอ่านยอดจริงมาแล้ว
      // คิดเปอร์เซ็นต์ใหม่เองอาจได้เศษไม่ตรงกับที่ร้านคิด
      if (parsed.discount) changes.discount = amountAdjustment(parsed.discount);
      if (parsed.serviceCharge) changes.serviceCharge = amountAdjustment(parsed.serviceCharge);
      if (parsed.vat) changes.vat = amountAdjustment(parsed.vat, parsed.vatIncluded);
    }

    /**
     * ใช้ยอดสุทธิที่พิมพ์บนใบเสร็จเป็นหลัก ไม่ใช่ยอดที่บวกจากรายการที่แกะได้
     * ถ้า OCR อ่านตกไปบรรทัดหนึ่ง สองยอดจะไม่ตรงกัน แล้วแอปจะเตือนตอนตรวจสอบ
     * ซึ่งเป็นสิ่งที่ต้องการ ดีกว่าปล่อยให้ยอดวิ่งตามรายการที่ขาดไปเงียบๆ
     */
    if (parsed.total) {
      changes.statedTotal = parsed.total;
      onTotalTouched();
    }

    patch(changes);
    close();
  };

  const hasPhoto = photoIds.length > 0;
  const money = (amount: number) => formatMoney(amount, bill.currency);

  return (
    <>
      <input
        ref={nativeRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => accept(event.target.files?.[0])}
      />
      <input
        ref={libraryRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        data-testid="scan-library"
        onChange={(event) => accept(event.target.files?.[0])}
      />

      <button
        type="button"
        className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left transition active:scale-[0.99] ${
          bill.items.length === 0 ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent'
        }`}
        disabled={adding}
        onClick={() => (hasPhoto ? void start(photoIds[photoIds.length - 1]) : shoot())}
      >
        <Icon name="camera" size={26} />
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] font-semibold">
            {adding ? 'กำลังเตรียมรูป…' : hasPhoto ? 'อ่านรายการจากรูปบิล' : 'สแกนบิล'}
          </span>
          <span className="block text-[13px]">อ่านชื่อ จำนวน และราคาให้ ไม่ต้องพิมพ์เอง</span>
        </span>
        <Icon name="next" />
      </button>
      {error && !open && (
        <p role="alert" className="note-warn mt-2">
          {error}
        </p>
      )}

      {camera && (
        <CameraView
          onShot={(photo) => void accept(photo)}
          onClose={() => setCamera(false)}
          onUseNative={() => {
            setCamera(false);
            nativeRef.current?.click();
          }}
          onUseLibrary={() => {
            setCamera(false);
            libraryRef.current?.click();
          }}
        />
      )}

      <Sheet open={open} title="อ่านจากรูปบิล" onClose={close}>
        <PhotoPicker ids={photoIds} selected={picked} onSelect={(id) => void start(id)} />

        <div className="flex flex-wrap gap-x-4">
          <button type="button" className="link" onClick={() => setCropping((current) => !current)}>
            {cropping ? 'ซ่อนรูป' : isFullCrop(crop) ? 'ดูรูปและเลือกบริเวณ' : 'ดูกรอบที่ใช้อ่าน'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              close();
              shoot();
            }}
          >
            ถ่ายใหม่
          </button>
        </div>

        {cropping && (
          <>
            <CropBox
              photoId={picked}
              rect={crop}
              onChange={(next) => {
                run.current += 1;
                setWorking(false);
                setCrop(next);
                setParsed(null);
              }}
            />
            <p className="mt-1 text-2xs text-ink-soft">ลากมุมให้เหลือเฉพาะตัวบิล แล้วกดอ่านอีกครั้ง</p>
          </>
        )}

        {working ? (
          <div role="status" className="note mt-2 flex items-center gap-3">
            <span className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            <span>
              กำลังอ่านบิล…
              <span className="block text-2xs text-ink-soft">
                ครั้งแรกโหลดตัวอ่านภาษาไทยก่อน ถ้ายอดยังไม่ลงตัวจะลองอ่านอีกหลายแบบให้
              </span>
            </span>
          </div>
        ) : (
          !parsed && (
            <button type="button" className="btn-primary mt-2 w-full" onClick={() => void scan(picked, crop)}>
              อ่านอีกครั้ง
            </button>
          )
        )}
        {error && (
          <p role="alert" className="note-warn mt-2">
            {error}
          </p>
        )}

        {parsed && parsed.items.length > 0 && (
          <ScanStatus parsed={parsed} />
        )}

        {parsed && (parsed.items.length > 0 || parsed.total !== undefined) && (
          <div className="mt-4">
            {parsed.numberColumn && (
              <NumberRoleSwitch
                role={parsed.numberColumn.role}
                values={parsed.numberColumn.values}
                onChange={(role) => setParsed(withNumberRole(parsed, role))}
              />
            )}

            {parsed.shopName && (
              <label className="flex min-h-touch items-center gap-3 border-b border-rule py-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-accent"
                  checked={useName}
                  onChange={(event) => setUseName(event.target.checked)}
                />
                <span className="min-w-0 flex-1 truncate text-[15px]">{parsed.shopName}</span>
                <span className="text-2xs text-ink-soft">ใช้เป็นชื่อบิล</span>
              </label>
            )}

            {parsed.items.length > 0 && (
              <>
                <div className="mt-3 flex items-center justify-between">
                  <p className="label">อ่านได้ {parsed.items.length} รายการ</p>
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      setSkipped(
                        chosen.length === parsed.items.length
                          ? new Set(parsed.items.map((_, index) => index))
                          : new Set(),
                      )
                    }
                  >
                    {chosen.length === parsed.items.length ? 'เอาออกทั้งหมด' : 'เลือกทั้งหมด'}
                  </button>
                </div>
                <ul>
                  {parsed.items.map((entry, index) => (
                    <li key={index}>
                      <label className="flex min-h-touch items-center gap-3 border-b border-rule py-2.5">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-accent"
                          checked={!skipped.has(index)}
                          onChange={(event) => {
                            const next = new Set(skipped);
                            if (event.target.checked) next.delete(index);
                            else next.add(index);
                            setSkipped(next);
                          }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-[15px]">{entry.name}</span>
                          {entry.quantity > 1 && (
                            <span className="text-2xs text-ink-soft">
                              {entry.quantity} ชิ้น × {money(entry.unitPrice)}
                            </span>
                          )}
                        </span>
                        <span className="tnum text-[15px] font-medium">{money(entry.lineTotal)}</span>
                      </label>
                      {entry.quantityUnsure && (
                        <QuantityFix
                          name={entry.name}
                          lineTotal={entry.lineTotal}
                          onChange={(quantity) => setParsed(withQuantity(parsed, index, quantity))}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {(parsed.discount || parsed.serviceCharge || parsed.vat) && (
              <label className="flex min-h-touch items-center gap-3 border-b border-rule py-2.5">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-accent"
                  checked={useFees}
                  onChange={(event) => setUseFees(event.target.checked)}
                />
                <span className="flex-1 text-[15px]">
                  ใส่ค่าธรรมเนียมตามบิล
                  <span className="block text-2xs text-ink-soft">
                    {[
                      parsed.discount && `ส่วนลด ${money(parsed.discount)}`,
                      parsed.serviceCharge && `ค่าบริการ ${money(parsed.serviceCharge)}`,
                      parsed.vat &&
                        `VAT ${money(parsed.vat)}${parsed.vatIncluded ? ' (รวมในราคาแล้ว)' : ''}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </label>
            )}

            <div className="mt-3 space-y-1">
              {chosen.length > 0 && (
                <p className="flex items-baseline justify-between text-[14px]">
                  <span className="text-ink-soft">รวมรายการที่เลือก</span>
                  <span className="tnum">
                    {money(chosen.reduce((total, entry) => total + entry.lineTotal, 0))}
                  </span>
                </p>
              )}
              {parsed.total !== undefined && (
                <p className="flex items-baseline justify-between">
                  <span className="text-[14px] text-ink-soft">ยอดสุทธิที่อ่านได้</span>
                  <span className="tnum text-[20px] font-semibold">{money(parsed.total)}</span>
                </p>
              )}
            </div>

            {bill.items.length > 0 && chosen.length > 0 && (
              <div className="mt-4">
                <p className="label">บิลนี้มี {bill.items.length} รายการอยู่แล้ว</p>
                <div className="mt-1.5 flex gap-2">
                  {[true, false].map((mode) => (
                    <button
                      key={String(mode)}
                      type="button"
                      aria-pressed={replace === mode}
                      className={`chip ${replace === mode ? 'chip-on' : ''}`}
                      onClick={() => setReplace(mode)}
                    >
                      {mode ? 'แทนที่ของเดิม' : 'เพิ่มต่อท้าย'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              className="btn-primary mt-4 w-full"
              disabled={chosen.length === 0 && !parsed.total}
              onClick={apply}
            >
              ใส่ลงบิล{chosen.length > 0 ? ` ${chosen.length} รายการ` : ''}
            </button>
            <p className="mt-2 text-center text-2xs text-ink-soft">
              ตัวอ่านพลาดได้ เทียบจำนวนและยอดสุทธิกับบิลจริงก่อนบันทึก
            </p>
          </div>
        )}
      </Sheet>
    </>
  );
}

function ScanStatus({ parsed }: { parsed: ParsedReceipt }) {
  if (parsed.confidence < MIN_CONFIDENCE) {
    return (
      <p className="note-warn mt-2">
        รูปนี้อ่านได้ไม่ชัด ตัวเลขอาจไม่ใช่ของจริง
        <span className="block text-2xs">ถ่ายใหม่ให้บิลเต็มกรอบ วางแบน ไม่มีเงาทับ จะต่างกันมาก</span>
      </p>
    );
  }
  if (parsed.reconciled) {
    return (
      <p className="note mt-2 flex items-start gap-2">
        <Icon name="check" className="text-settled" />
        <span>รายการบวกกันตรงกับยอดที่อ่านได้</span>
      </p>
    );
  }
  return (
    <p className="note-warn mt-2">
      รายการบวกกันไม่ตรงกับยอดบนบิล จึงยังไม่เลือกให้
      <span className="block text-2xs">ติ๊กเฉพาะรายการที่ตรงกับใบจริง แล้วเพิ่มที่ขาดเองได้</span>
    </p>
  );
}

/**
 * เลขจำนวนที่อ่านไม่เห็น ยอดรวมตรวจให้ไม่ได้เพราะราคาบรรทัดถูกอยู่แล้ว
 * จึงต้องบอกตรงบรรทัดนั้น และให้ใส่ได้เลยโดยไม่ต้องไปแก้ทีหลัง
 */
function QuantityFix({
  name,
  lineTotal,
  onChange,
}: {
  name: string;
  lineTotal: number;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="note-warn my-2 flex flex-wrap items-center gap-2">
      <span className="flex-1">อ่านจำนวนไม่ชัด บนบิลเขียนกี่ชิ้น</span>
      <span className="flex gap-1.5">
        {[1, 2, 3, 4].map((count) => (
          <button
            key={count}
            type="button"
            className="tap rounded-lg bg-paper font-semibold text-ink disabled:opacity-30"
            aria-label={`${name} ${count} ชิ้น`}
            // หารราคาไม่ลงตัว แปลว่าไม่ใช่จำนวนนี้
            disabled={lineTotal % count !== 0}
            onClick={() => onChange(count)}
          >
            {count}
          </button>
        ))}
      </span>
    </div>
  );
}

/** เลขหน้ารายการแปลได้สองอย่าง แอปตัดสินให้ก่อน แต่ต้องแก้ได้ในแตะเดียว */
function NumberRoleSwitch({
  role,
  values,
  onChange,
}: {
  role: NumberRole;
  values: (number | null)[];
  onChange: (role: NumberRole) => void;
}) {
  const sample = values
    .filter((value) => value !== null)
    .slice(0, 5)
    .join(', ');
  return (
    <fieldset>
      <legend className="label">เลขในคอลัมน์นี้ ({sample}…) คืออะไร</legend>
      <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl bg-paper-sunk p-1">
        {(['quantity', 'sequence'] as const).map((entry) => (
          <button
            key={entry}
            type="button"
            aria-pressed={role === entry}
            className={`min-h-touch rounded-lg text-[14px] ${
              role === entry ? 'bg-paper font-semibold text-accent shadow-sm' : 'text-ink-soft'
            }`}
            onClick={() => onChange(entry)}
          >
            {entry === 'quantity' ? 'จำนวนที่สั่ง' : 'ลำดับที่'}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function amountAdjustment(value: number, included = false): Adjustment {
  return { mode: 'amount', value, included };
}
