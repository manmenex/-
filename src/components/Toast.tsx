import { useEffect } from 'react';
import { create } from 'zustand';

interface ToastState {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

const useToast = create<{ toast: ToastState | null }>(() => ({ toast: null }));
let nextId = 1;

/** ข้อความสั้นๆ ยืนยันว่าทำแล้ว เรียกได้จากทุกที่ รวมถึงก่อนเปลี่ยนหน้า */
export function showToast(text: string, action?: ToastState['action']): void {
  useToast.setState({ toast: { id: nextId++, text, action } });
}

export function ToastHost() {
  const toast = useToast((state) => state.toast);

  useEffect(() => {
    if (!toast) return;
    // มีปุ่มให้กด ต้องให้เวลานานกว่าข้อความเฉยๆ
    const timer = window.setTimeout(
      () => useToast.setState({ toast: null }),
      toast.action ? 6000 : 2600,
    );
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-[60] mx-auto flex max-w-[430px] justify-center px-4"
      style={{ bottom: 'calc(5.75rem + env(safe-area-inset-bottom) + var(--keyboard-inset, 0px))' }}
    >
      {toast && (
        <div
          key={toast.id}
          className="toast-enter pointer-events-auto flex min-h-touch items-center gap-3 rounded-full bg-ink px-5 text-[14px] text-paper shadow-lg"
        >
          <span>{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="tap -mr-3 px-3 font-semibold underline"
              onClick={() => {
                toast.action?.run();
                useToast.setState({ toast: null });
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
