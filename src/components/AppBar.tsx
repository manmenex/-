import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, type IconName } from './Icon';

export function AppBar({
  title,
  subtitle,
  back,
  action,
}: {
  title: string;
  subtitle?: string;
  /** หน้าที่จะไปถ้าไม่มีประวัติให้ย้อน เช่นเปิดจากลิงก์ตรง */
  back?: string | (() => void);
  action?: ReactNode;
}) {
  const navigate = useNavigate();
  const onBack = () => {
    if (typeof back === 'function') back();
    // ย้อนตามจริง ไม่ใช่เปิดหน้าใหม่ทับ ไม่งั้นปุ่มกลับของเครื่องจะพาวนกลับมาหน้านี้อีก
    else if (Number(window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(back ?? '/', { replace: true });
  };

  return (
    <header className="sticky top-0 z-20 bg-canvas/95 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="flex min-h-[3.5rem] items-center gap-1 px-2 py-1">
        {back !== undefined && (
          <button
            type="button"
            onClick={onBack}
            className="tap flex items-center justify-center rounded-full text-ink active:bg-paper-sunk"
            aria-label="ย้อนกลับ"
          >
            <Icon name="back" size={24} />
          </button>
        )}
        <div className={`min-w-0 flex-1 ${back === undefined ? 'px-3' : ''}`}>
          {/* leading สูงพอให้วรรณยุกต์ไม่โดนตัดหัว */}
          <h1 className="truncate text-[19px] font-semibold leading-[1.6]">{title}</h1>
          {subtitle && <p className="-mt-1 truncate text-2xs text-ink-soft">{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}

/** ปุ่มไอคอนบนแถบหัว ต้องมีชื่อให้โปรแกรมอ่านจอเสมอ */
export function BarButton({
  icon,
  label,
  onClick,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="tap flex items-center justify-center rounded-full text-ink-soft active:bg-paper-sunk"
      aria-label={label}
      onClick={onClick}
    >
      <Icon name={icon} size={22} />
    </button>
  );
}
