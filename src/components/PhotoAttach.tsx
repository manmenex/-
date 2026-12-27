import { useEffect, useRef, useState } from 'react';
import { useBackClose } from '../lib/backStack';
import { compressImage } from '../lib/image';
import { useFocusTrap } from '../lib/useFocusTrap';
import { loadPhoto, savePhoto } from '../store/photos';
import { Icon } from './Icon';

/**
 * PhotoAttach — ถ่ายรูปบิลหรือสลิปโอนแนบไว้กับรายการ
 *
 * capture="environment" บนมือถือจะเปิดกล้องหลังให้เลย ส่วนบนคอมจะกลายเป็น
 * ตัวเลือกไฟล์ธรรมดา จึงมีปุ่ม "เลือกจากคลังรูป" แยกไว้ด้วย
 * (บางเครื่องกดปุ่มกล้องแล้วเลือกรูปเก่าไม่ได้)
 *
 * รูปถูกย่อและบีบอัดก่อนเก็บเสมอ ดูเหตุผลใน lib/image.ts
 */
export function PhotoAttach({
  ids,
  onChange,
  label,
  max = 4,
}: {
  ids: string[];
  onChange: (ids: string[]) => void;
  label: string;
  max?: number;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);

  const full = ids.length >= max;
  // ย่อรูปใช้เวลา ระหว่างนั้นรายการอาจเปลี่ยนไปแล้ว ต้องต่อท้ายของล่าสุดเสมอ
  const latest = useRef(ids);
  latest.current = ids;

  const accept = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const room = max - ids.length;
      const added: string[] = [];
      for (const file of [...files].slice(0, room)) {
        const { blob } = await compressImage(file);
        added.push(await savePhoto(blob));
      }
      onChange([...latest.current, ...added]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'บันทึกรูปไม่สำเร็จ');
    } finally {
      setBusy(false);
      if (cameraRef.current) cameraRef.current.value = '';
      if (libraryRef.current) libraryRef.current.value = '';
    }
  };

  /**
   * เอาออกจากรายการเท่านั้น ยังไม่ลบไฟล์
   * ถ้าลบตรงนี้แล้วผู้ใช้กดทิ้งร่าง บิลตัวจริงจะชี้ไปหารูปที่ไม่มีแล้ว
   * ไฟล์ที่ไม่มีใครอ้างถึงมีรอบเก็บกวาดจัดการให้อยู่แล้ว
   */
  const remove = (id: string) => onChange(latest.current.filter((entry) => entry !== id));

  return (
    <div>
      <p className="label">{label}</p>

      {ids.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-4">
          {ids.map((id) => (
            <li key={id} className="relative">
              <button
                type="button"
                className="block h-20 w-20 overflow-hidden rounded-xl bg-paper-sunk"
                onClick={() => setViewing(id)}
                aria-label="ดูรูปเต็ม"
              >
                <PhotoThumb id={id} />
              </button>
              <button
                type="button"
                className="absolute -right-3 -top-3 flex h-touch w-touch items-center justify-center"
                onClick={() => remove(id)}
                aria-label="ลบรูปนี้"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-paper">
                  <Icon name="close" size={14} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="btn-quiet flex-1"
          disabled={busy || full}
          onClick={() => cameraRef.current?.click()}
        >
          <Icon name="camera" />
          {busy ? 'กำลังบันทึก…' : 'ถ่ายรูป'}
        </button>
        <button
          type="button"
          className="btn-quiet flex-1"
          disabled={busy || full}
          onClick={() => libraryRef.current?.click()}
        >
          เลือกจากคลัง
        </button>
      </div>

      {full && <p className="mt-1 text-2xs text-ink-faint">แนบได้สูงสุด {max} รูป</p>}
      {error && <p className="mt-1 text-2xs text-owed">{error}</p>}

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => accept(event.target.files)}
      />
      <input
        ref={libraryRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(event) => accept(event.target.files)}
      />

      {viewing && <PhotoViewer id={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

/** โหลด Blob จาก IndexedDB มาแสดง และคืน object URL ทุกครั้งที่เลิกใช้ */
function usePhotoUrl(id: string | null): { url: string | null; missing: boolean } {
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!id) {
      setUrl(null);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setMissing(false);
    loadPhoto(id)
      .then((blob) => {
        if (cancelled) return;
        if (!blob) {
          setMissing(true);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  return { url, missing };
}

export function PhotoThumb({ id }: { id: string }) {
  const { url, missing } = usePhotoUrl(id);
  if (!url) {
    return (
      <span className="flex h-full w-full items-center justify-center text-center text-2xs text-ink-faint">
        {missing && 'ไม่พบรูป'}
      </span>
    );
  }
  return <img src={url} alt="" className="h-full w-full object-cover" />;
}

/**
 * เลือกว่าจะอ่านรูปไหน — โผล่เฉพาะตอนแนบไว้หลายรูป
 * แนบรูปบิลกับรูปสลิปไว้ด้วยกัน แล้วสั่งอ่านทั้งคู่จะได้ตัวเลขปนกันมั่ว
 */
export function PhotoPicker({
  ids,
  selected,
  onSelect,
}: {
  ids: string[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  if (ids.length < 2) return null;
  return (
    <div className="mt-2">
      <p className="text-2xs text-ink-soft">อ่านจากรูปไหน</p>
      <ul className="mt-1 flex flex-wrap gap-2">
        {ids.map((id, index) => {
          const active = id === selected;
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={active}
                aria-label={`อ่านจากรูปที่ ${index + 1}`}
                className={`block h-16 w-16 overflow-hidden rounded-xl border-2 ${
                  active ? 'border-accent' : 'border-rule opacity-50'
                }`}
                onClick={() => onSelect(id)}
              >
                <PhotoThumb id={id} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** รูปย่อแบบอ่านอย่างเดียว กดแล้วเปิดเต็มจอ ใช้ในหน้าที่แก้ไขไม่ได้ */
export function PhotoLightbox({ id, label = 'ดูรูป', size = 36 }: { id: string; label?: string; size?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="shrink-0 overflow-hidden rounded-lg bg-paper-sunk"
        style={{ width: size, height: size }}
        onClick={() => setOpen(true)}
        aria-label={label}
      >
        <PhotoThumb id={id} />
      </button>
      {open && <PhotoViewer id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function PhotoViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const { url, missing } = usePhotoUrl(id);
  const panel = useRef<HTMLDivElement>(null);
  useBackClose(true, onClose);
  useFocusTrap(true, panel, onClose);

  return (
    <div
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="รูปที่แนบไว้"
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 pt-[env(safe-area-inset-top)] text-white outline-none"
    >
      <div className="flex justify-end p-3">
        <button type="button" className="tap px-3 text-[15px]" onClick={onClose}>
          ปิด
        </button>
      </div>
      <button
        type="button"
        aria-label="แตะรูปเพื่อปิด"
        className="flex flex-1 items-center justify-center overflow-auto p-3"
        onClick={onClose}
      >
        {url ? (
          <img src={url} alt="รูปที่แนบไว้" className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-sm text-white/80">{missing ? 'ไม่พบรูปนี้ในเครื่องแล้ว' : 'กำลังเปิดรูป…'}</span>
        )}
      </button>
    </div>
  );
}
