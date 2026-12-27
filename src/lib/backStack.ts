import { useEffect, useRef } from 'react';

/**
 * backStack.ts — ให้ปุ่มย้อนกลับของเครื่องปิดแผ่นที่เปิดอยู่ แทนที่จะออกจากหน้า
 *
 * บนมือถือคนปัดกลับเพื่อ "ปิดสิ่งที่อยู่บนสุด" เสมอ ของเดิมแผ่นสแกนเปิดอยู่แล้วปัด
 * จะหลุดออกจากหน้ากรอกบิลทั้งหน้า
 *
 * ทำโดยเพิ่ม history หนึ่งช่องต่อหนึ่งแผ่น แล้วคอยปรับจำนวนช่องให้เท่ากับจำนวนแผ่น
 * ปรับแบบรวบทีเดียวหลังเรนเดอร์ เพราะ history.back() ทำงานทีหลัง ถ้าสั่งทันที
 * แล้วมีหน้าใหม่เปิดต่อ มันจะย้อนหน้าใหม่นั้นแทน
 */
interface Layer {
  close: () => void;
}

const layers: Layer[] = [];
let ignoreNextPop = false;
let afterPop: (() => void) | null = null;
let scheduled = false;

const depth = (): number => Number(window.history.state?.layer ?? 0);

function sync() {
  scheduled = false;
  const current = depth();
  if (layers.length > current) {
    for (let next = current + 1; next <= layers.length; next += 1) {
      window.history.pushState({ ...window.history.state, layer: next }, '');
    }
  } else if (layers.length < current) {
    ignoreNextPop = true;
    window.history.go(layers.length - current);
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  window.setTimeout(sync, 0);
}

function onPop() {
  if (ignoreNextPop) {
    ignoreNextPop = false;
    const run = afterPop;
    afterPop = null;
    run?.();
    return;
  }
  // ปัดกลับหนึ่งครั้งปิดหนึ่งแผ่น จากบนสุดลงมา
  while (layers.length > depth()) layers.pop()!.close();
}

if (typeof window !== 'undefined') window.addEventListener('popstate', onPop);

/** ระหว่างที่ active ปุ่มย้อนกลับของเครื่องจะเรียก close แทนการออกจากหน้า */
export function useBackClose(active: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    if (!active) return;
    const layer: Layer = { close: () => latest.current() };
    layers.push(layer);
    schedule();
    return () => {
      const at = layers.indexOf(layer);
      if (at >= 0) layers.splice(at, 1);
      schedule();
    };
  }, [active]);
}

/** เปลี่ยนหน้าทั้งที่ยังมีแผ่นเปิดอยู่ ต้องเก็บช่องของแผ่นออกก่อน ไม่งั้นย้อนกลับมาเจอหน้าซ้ำ */
export function leaveLayers(go: () => void): void {
  layers.length = 0;
  const current = depth();
  if (current === 0) {
    go();
    return;
  }
  ignoreNextPop = true;
  afterPop = go;
  window.history.go(-current);
}
