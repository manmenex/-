import type { Category } from '../core/types';

/** ไอคอนเส้นชุดเดียวทั้งแอป วาดเองเพราะใช้ไม่กี่ตัว ไม่คุ้มลากทั้งไลบรารีมา */
const PATHS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  trash: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  palette: 'M12 3a9 9 0 100 18c1.500 0 2-1 1.600-2.200-.5-1.500.4-2.800 2-2.800H18a3 3 0 003-3c0-5.500-4-10-9-10zM7.500 11h.01M10 7.500h.01M14.500 7.500h.01M17 11h.01',
  share: 'M12 15V4M8 7.5L12 4l4 3.5M6 11H5v9h14v-9h-1',
  copy: 'M9 9h10v11H9zM5 15V4h10',
  receipt: 'M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21zM9 8h6M9 12h6',
  camera: 'M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 16.5a3 3 0 100-6 3 3 0 000 6z',
  transfer: 'M4 9h14M14 5l4 4-4 4M20 15H6M10 11l-4 4 4 4',
  wheel: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4',
  exchange: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 8l3 4 3-4M12 12v5M9.5 13h5',
  archive: 'M4 5h16v4H4zM5.5 9v10h13V9M10 13h4',
  food: 'M7 3v7a2 2 0 002 2v9M5 3v5M9 3v5M11 3v7a2 2 0 01-2 2M17 21v-7h-2V7c0-2.5 1-4 2-4z',
  drink: 'M6 4h12l-1.4 16H7.4zM6.6 10h10.8',
  transport: 'M5 16V9l2-4h10l2 4v7zM5 11h14M7 16v3M17 16v3M8 13.5h.01M16 13.5h.01',
  lodging: 'M3 19V6M3 15h18v4M21 15v-3a3 3 0 00-3-3h-7v6M7 12a1.6 1.6 0 100-3.2A1.6 1.6 0 007 12z',
  ticket: 'M4 7h16v3.5a1.5 1.5 0 000 3V17H4v-3.500a1.500 1.500 0 000-3zM14 7v2M14 11.500v1M14 15v2',
  shopping: 'M5 8h14l-1 12H6zM9 8V7a3 3 0 016 0v1',
  other: 'M6 12h.01M12 12h.01M18 12h.01',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 20,
  className = '',
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export function CategoryIcon({ category, size = 40 }: { category: Category; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent"
      style={{ width: size, height: size }}
    >
      <Icon name={category} size={Math.round(size * 0.5)} />
    </span>
  );
}
