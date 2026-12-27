import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../core/currency';
import type { Money } from '../core/types';
import { PhotoPicker } from './PhotoAttach';
import { CropBox } from './CropBox';
import { FULL_CROP, isFullCrop, type CropRect } from '../lib/crop';
import { loadPhoto } from '../store/photos';
import type { AmountCandidate } from '../lib/ocr';

/**
 * ScanAmount — อ่านตัวเลขจากรูปที่แนบไว้ แล้วให้แตะเลือก
 *
 * ย้ำอีกครั้งว่านี่คือ "เสนอให้เลือก" ไม่ใช่ "กรอกให้" — เหตุผลอยู่ใน lib/ocr.ts
 * ปุ่มนี้จึงไม่เคยเปลี่ยนค่าในช่องกรอกเองจนกว่าผู้ใช้จะแตะตัวเลข
 *
 * tesseract โหลดแบบ lazy ตอนกดปุ่มเท่านั้น ไฟล์เครื่องยนต์รวมกัน 8.5 MB
 * คนที่ไม่ได้ใช้ปุ่มนี้จะไม่โดนโหลดเลย
 */
export function ScanAmount({
  photoIds,
  currency,
  onPick,
  hint,
}: {
  photoIds: string[];
  currency?: string;
  onPick: (amount: Money) => void;
  hint: string;
}) {
  const [state, setState] = useState<'idle' | 'working' | 'done'>('idle');
  const [candidates, setCandidates] = useState<AmountCandidate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState(photoIds[0]);
  const [crop, setCrop] = useState<CropRect>(FULL_CROP);
  const [cropping, setCropping] = useState(false);
  /** ผลของรูปเก่าที่เพิ่งอ่านเสร็จ ต้องไม่มาโผล่ใต้รูปที่เพิ่งเลือก */
  const run = useRef(0);

  // ลบรูปที่เลือกไว้ทิ้ง ให้ตกไปที่รูปแรกที่ยังเหลือ ไม่งั้นกดอ่านแล้วไม่มีอะไรเกิดขึ้น
  useEffect(() => {
    if (photoIds.length > 0 && !photoIds.includes(picked)) setPicked(photoIds[0]);
  }, [photoIds, picked]);

  if (photoIds.length === 0) return null;

  const scan = async () => {
    const mine = ++run.current;
    setState('working');
    setError(null);
    setCandidates([]);
    try {
      const { readAmounts } = await import('../lib/ocr');
      const blob = await loadPhoto(picked);
      const ranked = blob ? await readAmounts(blob, crop) : [];
      if (mine !== run.current) return;
      setCandidates(ranked);
      setState('done');
      if (ranked.length === 0) setError('อ่านตัวเลขจากรูปนี้ไม่ออก ลองถ่ายใหม่ให้ชัดขึ้นหรือพิมพ์เอง');
    } catch (cause) {
      if (mine !== run.current) return;
      setState('idle');
      setError(
        cause instanceof Error && /fetch|network|load/i.test(cause.message)
          ? 'โหลดตัวอ่านตัวเลขไม่สำเร็จ — ครั้งแรกต้องต่อเน็ตก่อน หลังจากนั้นใช้ออฟไลน์ได้'
          : 'อ่านรูปไม่สำเร็จ ลองใหม่อีกครั้งหรือพิมพ์เอง',
      );
    }
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        className="link disabled:text-ink-faint"
        disabled={state === 'working'}
        onClick={scan}
      >
        {state === 'working' ? 'กำลังอ่านรูป…' : state === 'done' ? 'อ่านรูปอีกครั้ง' : hint}
      </button>

      <PhotoPicker
        ids={photoIds}
        selected={picked}
        onSelect={(id) => {
          run.current += 1;
          setPicked(id);
          setCandidates([]);
          setState('idle');
          setError(null);
          setCrop(FULL_CROP);
        }}
      />

      {state === 'working' && (
        <p className="mt-1 text-2xs text-ink-soft">
          ครั้งแรกต้องโหลดตัวอ่านก่อน อาจนานสักหน่อย ครั้งต่อไปจะเร็วขึ้น
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          className="link"
          onClick={() => setCropping((current) => !current)}
        >
          {cropping ? 'ซ่อนกรอบ' : 'ครอบเฉพาะช่องยอดเงิน'}
        </button>
        {!isFullCrop(crop) && <span className="text-2xs text-ink-soft">เลือกไว้บางส่วน</span>}
      </div>

      {cropping && (
        <CropBox
          photoId={picked}
          rect={crop}
          onChange={(next) => {
            run.current += 1;
            setCrop(next);
            setCandidates([]);
            setState('idle');
          }}
        />
      )}

      {candidates.length > 0 && (
        <>
          <p className="mt-2 text-2xs text-ink-soft">แตะยอดที่ตรงกับบนรูป</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {candidates.map((candidate) => (
              <button
                key={candidate.value}
                type="button"
                className="chip tnum text-[15px] text-ink"
                onClick={() => onPick(candidate.value)}
              >
                {formatMoney(candidate.value, currency)}
              </button>
            ))}
          </div>
          <p className="mt-1 text-2xs text-ink-soft">
            ตัวอ่านอัตโนมัติพลาดได้ เทียบกับบิลจริงก่อนทุกครั้ง
          </p>
        </>
      )}

      {error && <p className="mt-1 text-2xs text-owed">{error}</p>}
    </div>
  );
}
