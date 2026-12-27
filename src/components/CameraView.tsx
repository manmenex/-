import { useEffect, useRef, useState } from 'react';
import { useBackClose } from '../lib/backStack';
import {
  captureShot,
  closeCamera,
  hasTorch,
  hintFor,
  openCamera,
  probeVideo,
  setTorch,
  type ShotHint,
} from '../lib/camera';
import { useFocusTrap } from '../lib/useFocusTrap';
import { Icon } from './Icon';

const HINT: Record<ShotHint, string> = {
  dark: 'แสงน้อย ถือนิ่งๆ แอปจะรวมหลายภาพให้',
  blurry: 'ยังไม่ชัด ถือให้นิ่งหรือขยับเข้าใกล้อีกนิด',
  shadow: 'มีเงาพาดบนบิล ลองขยับมุม',
  ready: 'ชัดแล้ว กดถ่ายได้เลย',
};

/**
 * CameraView — กล้องเต็มจอสำหรับถ่ายบิล
 * เปิดไม่ได้ (ไม่อนุญาต หรือเครื่องไม่รองรับ) จะถอยไปใช้กล้องของเครื่องแทนเสมอ
 */
export function CameraView({
  onShot,
  onClose,
  onUseNative,
  onUseLibrary,
}: {
  onShot: (photo: Blob) => void;
  onClose: () => void;
  onUseNative: () => void;
  onUseLibrary: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<'opening' | 'live' | 'shooting' | 'failed'>('opening');
  const [hint, setHint] = useState<ShotHint | null>(null);
  const [torch, setTorchState] = useState<boolean | null>(null);
  const [progress, setProgress] = useState(0);
  useBackClose(true, onClose);
  useFocusTrap(true, panel, onClose);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const stream = await openCamera();
        if (!alive) {
          closeCamera(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        if (!alive) return;
        if (hasTorch(stream)) setTorchState(false);
        setStatus('live');
      } catch {
        if (alive) setStatus('failed');
      }
    })();
    return () => {
      alive = false;
      closeCamera(streamRef.current);
      streamRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (status !== 'live') return;
    const timer = window.setInterval(() => {
      const light = videoRef.current && probeVideo(videoRef.current);
      if (light) setHint(hintFor(light));
    }, 500);
    return () => window.clearInterval(timer);
  }, [status]);

  const shoot = async () => {
    if (status !== 'live' || !videoRef.current) return;
    setStatus('shooting');
    setProgress(0);
    try {
      const photo = await captureShot(videoRef.current, (done, total) => setProgress(done / total));
      navigator.vibrate?.(20);
      onShot(photo);
    } catch {
      setStatus('live');
    }
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label="ถ่ายรูปบิล"
      tabIndex={-1}
      className="fixed inset-0 z-[70] flex flex-col bg-black text-white outline-none"
    >
      <div className="flex items-center justify-between px-2 pt-[env(safe-area-inset-top)]">
        <button
          type="button"
          className="tap flex items-center justify-center"
          aria-label="ปิดกล้อง"
          onClick={onClose}
        >
          <Icon name="close" size={24} />
        </button>
        {torch !== null && (
          <button
            type="button"
            aria-pressed={torch}
            className={`min-h-touch rounded-full px-4 text-[14px] font-medium ${
              torch ? 'bg-white text-black' : 'bg-white/20'
            }`}
            onClick={async () => {
              try {
                await setTorch(streamRef.current!, !torch);
                setTorchState(!torch);
              } catch {
                setTorchState(null);
              }
            }}
          >
            {torch ? 'ปิดไฟฉาย' : 'เปิดไฟฉาย'}
          </button>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
        {status === 'failed' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
            <p className="text-[17px] font-semibold">เปิดกล้องในแอปไม่ได้</p>
            <p className="mt-1 text-[14px] text-white/80">
              อาจยังไม่ได้อนุญาตให้ใช้กล้อง ใช้กล้องของเครื่องหรือเลือกรูปแทนได้
            </p>
          </div>
        ) : (
          <div aria-hidden className="pointer-events-none absolute inset-x-8 inset-y-6 rounded-2xl border-2 border-white/60" />
        )}
        {status !== 'failed' && (
          <p
            role="status"
            className="absolute inset-x-0 bottom-3 mx-auto w-fit max-w-[90%] rounded-full bg-black/70 px-4 py-2 text-center text-[14px]"
          >
            {status === 'opening'
              ? 'กำลังเปิดกล้อง…'
              : status === 'shooting'
                ? `ถือนิ่งๆ… ${Math.round(progress * 100)}%`
                : hint
                  ? HINT[hint]
                  : 'วางบิลให้เต็มกรอบ'}
          </p>
        )}
      </div>

      <div className="grid grid-cols-3 items-center px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
        <button type="button" className="tap text-[14px]" onClick={onUseLibrary}>
          คลังรูป
        </button>
        <button
          type="button"
          aria-label="ถ่ายรูป"
          disabled={status !== 'live'}
          className="mx-auto h-[4.5rem] w-[4.5rem] rounded-full border-4 border-white bg-white/90 bg-clip-content p-1 transition active:scale-95 disabled:opacity-40"
          onClick={shoot}
        />
        <button type="button" className="tap text-[14px]" onClick={onUseNative}>
          กล้องเครื่อง
        </button>
      </div>
    </div>
  );
}
