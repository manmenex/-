import { Component, type ReactNode } from 'react';

/** หน้าหนึ่งพังต้องไม่ทำให้ทั้งแอปเป็นจอขาว ข้อมูลยังอยู่ครบ แค่วาดไม่ได้ */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[app] หน้านี้วาดไม่ได้', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center px-6 text-center">
        <p className="text-[19px] font-semibold">หน้านี้เปิดไม่ได้</p>
        <p className="mt-2 text-[14px] text-ink-soft">
          ทริปและบิลยังอยู่ในเครื่องครบ ลองกลับหน้าแรกแล้วเปิดใหม่
        </p>
        <button
          type="button"
          className="btn-primary mt-6 w-full max-w-xs"
          onClick={() => {
            window.location.hash = '#/';
            window.location.reload();
          }}
        >
          กลับหน้าแรก
        </button>
      </div>
    );
  }
}
