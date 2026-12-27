import { useState } from 'react';
import {
  THEME_NAMES,
  THEME_ORDER,
  applyTheme,
  paletteOf,
  readTheme,
  toHex,
  type ThemeChoice,
  type ThemeId,
} from '../lib/theme';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

/** เลือกธีม แตะแล้วเปลี่ยนทั้งแอปทันที ไม่ต้องกดบันทึก */
export function ThemeSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [choice, setChoice] = useState<ThemeChoice>(readTheme);

  const change = (changes: Partial<ThemeChoice>) => {
    const next = { ...choice, ...changes };
    setChoice(next);
    applyTheme(next);
  };

  return (
    <Sheet open={open} title="ธีม" onClose={onClose}>
      <div role="radiogroup" aria-label="ธีม" className="grid grid-cols-3 gap-2">
        {THEME_ORDER.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={choice.id === id}
            className={`rounded-2xl border-2 p-1.5 text-[13px] transition active:scale-[0.97] ${
              choice.id === id ? 'border-accent font-semibold text-accent' : 'border-rule text-ink-soft'
            }`}
            onClick={() => change({ id })}
          >
            <Swatch choice={{ ...choice, id }} />
            <span className="mt-1.5 flex items-center justify-center gap-1 leading-relaxed">
              {choice.id === id && <Icon name="check" size={14} />}
              {THEME_NAMES[id]}
            </span>
          </button>
        ))}
      </div>

      {choice.id === 'custom' && (
        <div className="mt-4">
          <ColorRow
            label="สีพื้นหลัง"
            value={choice.background}
            onChange={(background) => change({ background })}
          />
          <ColorRow label="สีปุ่ม" value={choice.accent} onChange={(accent) => change({ accent })} />
          <p className="mt-2 text-2xs text-ink-soft">
            แอปปรับสีตัวหนังสือให้อ่านออกเอง ถ้าสีปุ่มกลืนกับพื้นจะปรับให้เข้มหรืออ่อนลง
          </p>
        </div>
      )}
    </Sheet>
  );
}

/** ภาพย่อของธีม: พื้น การ์ด ตัวหนังสือ และปุ่ม */
function Swatch({ choice }: { choice: ThemeChoice }) {
  if (choice.id === 'auto') {
    return (
      <span className="flex h-16 overflow-hidden rounded-xl" aria-hidden>
        <Mini id="white" half />
        <Mini id="black" half />
      </span>
    );
  }
  return (
    <span className="flex h-16 overflow-hidden rounded-xl" aria-hidden>
      <Mini id={choice.id} choice={choice} />
    </span>
  );
}

function Mini({ id, choice, half }: { id: ThemeId; choice?: ThemeChoice; half?: boolean }) {
  const { tokens } = paletteOf(choice ?? { ...readTheme(), id })!;
  const color = (name: string) => toHex(tokens[name]);
  return (
    <span className="flex flex-1 items-center justify-center" style={{ background: color('canvas') }}>
      <span
        className={`flex flex-col gap-1 rounded-md p-1.5 ${half ? 'w-9' : 'w-16'}`}
        style={{ background: color('paper'), boxShadow: `0 0 0 1px ${color('rule')}` }}
      >
        <span className="h-1.5 w-3/4 rounded-full" style={{ background: color('ink') }} />
        <span className="h-1.5 w-1/2 rounded-full" style={{ background: color('ink-faint') }} />
        <span className="h-2.5 rounded" style={{ background: color('accent') }} />
      </span>
    </span>
  );
}

function ColorRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-h-touch items-center gap-3 border-b border-rule py-2 text-[15px]">
      <span className="flex-1">{label}</span>
      <span className="tnum text-[13px] uppercase text-ink-soft">{value}</span>
      <input
        type="color"
        className="h-11 w-14 cursor-pointer rounded-lg border border-rule bg-paper p-1"
        value={value.toLowerCase()}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
