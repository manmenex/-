import { forwardRef, useEffect, useRef, useState } from 'react';
import { formatMoney, parseMoney } from '../core/currency';
import type { Money } from '../core/types';

/**
 * ปิดตัวช่วยของคีย์บอร์ดในทุกช่องกรอก
 * บนมือถือ iOS จะเดาว่าช่องที่มีคำว่า "ชื่อ" เป็นช่องกรอกชื่อคน
 * แล้วเด้งแถบ AutoFill Contact ขึ้นมาบังจอ ซึ่งไม่มีประโยชน์กับการกรอกบิล
 */
export const noAutofill = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const;

/**
 * ช่องกรอกเงิน — เปิด numeric keypad บนมือถือ
 * เก็บค่าเป็นข้อความระหว่างพิมพ์ แล้วแปลงเป็นสตางค์ทันทีที่อ่านได้
 */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  {
    value: Money | null;
    onChange: (value: Money | null) => void;
    placeholder?: string;
    className?: string;
    onEnter?: () => void;
    ariaLabel?: string;
    /** สกุลเงินของช่องนี้ ไม่ใส่ = บาท มีผลกับจำนวนทศนิยมที่รับและที่แสดง */
    currency?: string;
  }
>(function MoneyInput(
  { value, onChange, placeholder, className = '', onEnter, ariaLabel, currency },
  ref,
) {
  /**
   * ระหว่างพิมพ์ปล่อยข้อความตามที่ผู้ใช้พิมพ์ ไม่จัดรูปแบบให้ caret กระโดด
   * พอออกจากช่องค่อยใส่คอมมา (parseBaht อ่านคอมมาได้อยู่แล้ว)
   */
  const [text, setText] = useState(value === null ? '' : formatMoney(value, currency));
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value !== lastEmitted.current) {
      setText(value === null ? '' : formatMoney(value, currency));
      lastEmitted.current = value;
    }
  }, [value, currency]);

  // เปลี่ยนสกุลเงินแล้วต้องจัดรูปแบบใหม่ เช่น 1,500.00 บาท -> 1,500 เยน
  useEffect(() => {
    setText(lastEmitted.current === null ? '' : formatMoney(lastEmitted.current, currency));
  }, [currency]);

  return (
    <input
      ref={ref}
      type="text"
      inputMode="decimal"
      enterKeyHint="done"
      aria-label={ariaLabel}
      {...noAutofill}
      className={`field tnum text-right ${className}`}
      placeholder={placeholder ?? formatMoney(0, currency)}
      value={text}
      onChange={(event) => {
        const next = event.target.value.replace(/[^\d.,-]/g, '');
        setText(next);
        const parsed = next.trim() === '' ? null : parseMoney(next, currency);
        lastEmitted.current = parsed;
        onChange(parsed);
      }}
      // มียอดเติมไว้ให้แล้ว พิมพ์ใหม่ต้องแทนที่ ไม่ใช่ต่อท้ายจนกลายเป็น 2,323.751000
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => {
        const parsed = text.trim() === '' ? null : parseMoney(text, currency);
        if (parsed !== null) setText(formatMoney(parsed, currency));
        // แค่แตะแล้วเดินผ่าน ไม่ใช่การแก้ค่า ห้ามแจ้งว่าเปลี่ยน
        if (parsed === lastEmitted.current) return;
        lastEmitted.current = parsed;
        onChange(parsed);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onEnter?.();
      }}
    />
  );
});

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="label mb-1 block">{label}</span>
      <input
        type={type}
        className="field"
        value={value}
        placeholder={placeholder}
        {...noAutofill}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/**
 * ช่องกรอกจำนวนชิ้น
 *
 * เก็บเป็นข้อความระหว่างพิมพ์เพื่อให้ช่องว่างได้ชั่วคราว
 * ถ้าบังคับค่าขั้นต่ำเป็น 1 ทุกครั้งที่พิมพ์ พอผู้ใช้คลุมแล้วลบ ช่องจะเด้งกลับเป็น "1" ทันที
 * เลขที่พิมพ์ใหม่จะไปต่อท้าย/ต่อหน้าแทนที่จะแทนที่ — แก้เลขไม่ได้เลย
 * ค่าจะถูกปรับให้อย่างน้อย 1 ตอนออกจากช่องเท่านั้น
 */
export const QuantityInput = forwardRef<
  HTMLInputElement,
  {
    value: number;
    onChange: (value: number) => void;
    ariaLabel?: string;
    className?: string;
    /** กด Enter แล้วไปต่อ ไม่ต้องยกมือไปแตะช่องถัดไป */
    onEnter?: () => void;
  }
>(function QuantityInput({ value, onChange, ariaLabel = 'จำนวน', className = '', onEnter }, ref) {
  const [text, setText] = useState(String(value));
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value !== lastEmitted.current) {
      setText(String(value));
      lastEmitted.current = value;
    }
  }, [value]);

  return (
    <input
      ref={ref}
      type="text"
      inputMode="numeric"
      enterKeyHint="next"
      aria-label={ariaLabel}
      className={`field tnum text-right ${className}`}
      value={text}
      {...noAutofill}
      // แตะเข้ามาแล้วคลุมทั้งหมดให้เลย จะได้พิมพ์ทับได้ทันที
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const next = event.target.value.replace(/\D/g, '').slice(0, 4);
        setText(next);
        const parsed = Number(next);
        if (next !== '' && parsed >= 1) {
          lastEmitted.current = parsed;
          onChange(parsed);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && onEnter) {
          event.preventDefault();
          event.currentTarget.blur();
          onEnter();
        }
      }}
      onBlur={() => {
        const parsed = Number(text);
        const final = text === '' || parsed < 1 ? 1 : parsed;
        setText(String(final));
        if (final === lastEmitted.current) return;
        lastEmitted.current = final;
        onChange(final);
      }}
    />
  );
});

/**
 * ช่องกรอกเปอร์เซ็นต์
 *
 * เก็บข้อความดิบไว้ระหว่างพิมพ์ ของเดิมแปลงเป็นตัวเลขทุกตัวอักษร
 * พิมพ์ "7." จะเด้งกลับเป็น "7" ทันที จึงใส่ 7.5% ไม่ได้เลย
 */
export function PercentInput({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (value: number) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(value ? String(value) : '');
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value === lastEmitted.current) return;
    setText(value ? String(value) : '');
    lastEmitted.current = value;
  }, [value]);

  return (
    <input
      className="field tnum text-right"
      inputMode="decimal"
      aria-label={ariaLabel}
      value={text}
      placeholder="0"
      {...noAutofill}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        const next = event.target.value.replace(',', '.').replace(/[^\d.]/g, '').slice(0, 6);
        if (!/^\d*\.?\d*$/.test(next)) return;
        setText(next);
        lastEmitted.current = Number(next) || 0;
        onChange(lastEmitted.current);
      }}
    />
  );
}

export function Stepper({
  value,
  onChange,
  max,
}: {
  value: number;
  onChange: (value: number) => void;
  max?: number;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        className="tap flex items-center justify-center rounded-full bg-paper-sunk text-lg leading-none active:bg-rule"
        onClick={() => onChange(Math.max(0, value - 1))}
        aria-label="ลดจำนวน"
      >
        −
      </button>
      <span className="tnum w-6 text-center text-[15px]">{value}</span>
      <button
        type="button"
        className="tap flex items-center justify-center rounded-full bg-paper-sunk text-lg leading-none active:bg-rule"
        onClick={() => onChange(max === undefined ? value + 1 : Math.min(max, value + 1))}
        aria-label="เพิ่มจำนวน"
      >
        +
      </button>
    </span>
  );
}
