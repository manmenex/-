import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), select, textarea, a[href], summary';

/**
 * ขังโฟกัสไว้ในแผ่นที่เปิดอยู่ และคืนโฟกัสให้ปุ่มเดิมตอนปิด
 * ไม่งั้นคนใช้คีย์บอร์ดหรือโปรแกรมอ่านจอจะหลุดไปกดของที่อยู่ข้างหลังแผ่น
 */
export function useFocusTrap(
  active: boolean,
  panel: RefObject<HTMLElement>,
  onEscape: () => void,
): void {
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const before = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      // แผ่นซ้อนแผ่น ให้ตัวบนสุดรับคนเดียว
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] !== panel.current) return;
      if (event.key === 'Escape') {
        escape.current();
        return;
      }
      if (event.key !== 'Tab' || !panel.current) return;
      const targets = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (element) => element.offsetParent !== null,
      );
      if (targets.length === 0) return;
      const first = targets[0];
      const last = targets[targets.length - 1];
      const current = document.activeElement;
      if (event.shiftKey && (current === first || current === panel.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [active, panel]);
}
