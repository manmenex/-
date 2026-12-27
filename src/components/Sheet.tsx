import { useEffect, useRef, type ReactNode } from 'react';
import { useBackClose } from '../lib/backStack';
import { useFocusTrap } from '../lib/useFocusTrap';
import { Icon } from './Icon';

/** bottom sheet — เลื่อนขึ้นตอนเปิด ปิดได้ด้วยปุ่ม แตะฉากหลัง Esc หรือปัดย้อนกลับ */
export function Sheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useBackClose(open, onClose);
  useFocusTrap(open, panel, onClose);

  useEffect(() => {
    if (!open) return;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="sheet-dock fixed inset-x-0 top-0 z-50 flex items-end justify-center">
      <div aria-hidden className="absolute inset-0 bg-black/45" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-enter safe-pb relative max-h-[92%] w-full max-w-[430px] overflow-y-auto
                   overscroll-contain rounded-t-3xl bg-paper outline-none"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between bg-paper pb-1 pl-5 pr-2 pt-2">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button
            type="button"
            className="tap flex items-center justify-center rounded-full text-ink-soft active:bg-paper-sunk"
            aria-label="ปิด"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="px-5 pb-6 pt-2">{children}</div>
      </div>
    </div>
  );
}
