import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastHost } from './components/Toast';
import { useStorageStatus } from './store/storageStatus';
import { sweepPhotos, useTripStore } from './store/tripStore';
import { useKeyboardInset } from './lib/useKeyboardInset';
import { TripListScreen } from './screens/TripListScreen';
import { TripDashboardScreen } from './screens/TripDashboardScreen';
import { BillEditorScreen } from './screens/BillEditorScreen';
import { BillDetailScreen } from './screens/BillDetailScreen';
import { MemberDetailScreen } from './screens/MemberDetailScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SharedTripScreen } from './screens/SharedTripScreen';
import { RateCalculatorScreen } from './screens/RateCalculatorScreen';
import { QuickRateScreen } from './screens/QuickRateScreen';
import { WheelScreen } from './screens/WheelScreen';

export default function App() {
  const hydrated = useTripStore((state) => state.hydrated);
  const { unreadable, saveFailed } = useStorageStatus();
  const { pathname } = useLocation();
  const navigation = useNavigationType();

  // เปิดหน้าใหม่ต้องเริ่มจากบน แต่ตอนย้อนกลับให้เบราว์เซอร์พากลับไปที่เดิม
  useEffect(() => {
    if (navigation !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigation]);

  // แถบปุ่มล่างต้องยกตามแป้นพิมพ์ ไม่งั้นโดนบังตอนกรอกบิลบนมือถือ
  useKeyboardInset();

  /**
   * เก็บกวาดรูปที่ไม่มีบิลไหนอ้างถึงแล้ว
   *
   * ปกติลบตอนลบบิลอยู่แล้ว แต่ถ้าปิดแอปกลางคันตอนลบ หรือ import ทับข้อมูลเดิม
   * รูปอาจค้างกินที่โดยไม่มีทางเข้าถึงอีก รอบนี้จึงเป็นตาข่ายรับ
   * ต้องรอ hydrate ก่อน ไม่งั้นจะกวาดตอน state ยังว่างแล้วลบรูปทิ้งหมด
   */
  useEffect(() => {
    if (!hydrated) return;
    // รูปที่เพิ่งถ่ายในอีกหน้าต่างอาจยังไม่ถูกบันทึกลงบิล เว้นไว้หนึ่งวันก่อนถือว่ากำพร้า
    void sweepPhotos(24 * 60 * 60 * 1000).catch(() => undefined);
  }, [hydrated]);

  if (unreadable) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-[430px] flex-col items-center justify-center px-6 text-center">
        <p className="text-[19px] font-semibold">อ่านข้อมูลในเครื่องไม่ได้</p>
        <p className="mt-2 text-[14px] text-ink-soft">
          แอปหยุดไว้ก่อนเพื่อไม่ให้เขียนทับข้อมูลเดิม ลองเปิดใหม่ ถ้ายังไม่ได้ให้ปิดแท็บอื่นของแอปนี้แล้วลองอีกครั้ง
        </p>
        <button type="button" className="btn-primary mt-6 w-full" onClick={() => window.location.reload()}>
          ลองใหม่
        </button>
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-ink-faint">
        กำลังเปิดข้อมูล…
      </div>
    );
  }

  return (
    <div className="mx-auto min-h-dvh w-full max-w-[430px] bg-canvas">
      {saveFailed && (
        <p role="alert" className="note-warn mx-4 mt-3">
          บันทึกลงเครื่องไม่สำเร็จ พื้นที่อาจเต็ม อย่าเพิ่งปิดแอป ลบรูปหรือไฟล์ในเครื่องแล้วแก้อะไรสักอย่างเพื่อลองบันทึกใหม่
        </p>
      )}
      <ErrorBoundary key={pathname}>
      <div className="page-enter">
      <Routes>
        <Route path="/" element={<TripListScreen />} />
        <Route path="/archive" element={<TripListScreen archived />} />
        <Route path="/rate" element={<QuickRateScreen />} />
        <Route path="/settings" element={<SettingsScreen />} />
        <Route path="/share/:token" element={<SharedTripScreen />} />
        <Route path="/trip/:tripId" element={<TripDashboardScreen />} />
        <Route path="/trip/:tripId/bill/new" element={<BillEditorScreen />} />
        <Route path="/trip/:tripId/bill/:billId" element={<BillDetailScreen />} />
        <Route path="/trip/:tripId/bill/:billId/edit" element={<BillEditorScreen />} />
        <Route path="/trip/:tripId/member/:memberId" element={<MemberDetailScreen />} />
        <Route path="/trip/:tripId/settings" element={<SettingsScreen />} />
        <Route path="/trip/:tripId/rate" element={<RateCalculatorScreen />} />
        <Route path="/trip/:tripId/wheel" element={<WheelScreen />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </div>
      </ErrorBoundary>
      <ToastHost />
    </div>
  );
}
