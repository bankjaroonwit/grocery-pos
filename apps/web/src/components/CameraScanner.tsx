import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';

/**
 * สแกนบาร์โค้ดด้วยกล้อง (มือถือ/แท็บเล็ต) — ไม่ต้องติดตั้งแอป
 * หมายเหตุ: เบราว์เซอร์อนุญาตกล้องเฉพาะ HTTPS หรือ localhost → เข้าระบบผ่าน https:// (Caddy/Tailscale)
 */
export function CameraScanner({ onDetected, paused }: { onDetected: (code: string) => void; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const cb = useRef(onDetected);
  cb.current = onDetected;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [error, setError] = useState('');

  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('เบราว์เซอร์ไม่อนุญาตให้ใช้กล้องผ่านการเชื่อมต่อนี้ กรุณาเปิดระบบผ่าน https:// (ดูคู่มือการเชื่อมต่อมือถือ) หรือพิมพ์บาร์โค้ดเอง');
      return;
    }
    const reader = new BrowserMultiFormatReader();
    let cancelled = false;
    reader
      .decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video.current!, (result) => {
        if (!result || pausedRef.current) return;
        const code = result.getText();
        const now = Date.now();
        // กันอ่านซ้ำตัวเดิมรัว ๆ ภายใน 1.5 วินาที
        if (code === last.current.code && now - last.current.at < 1500) return;
        last.current = { code, at: now };
        navigator.vibrate?.(60);
        cb.current(code);
      })
      .then((c) => {
        if (cancelled) c.stop();
        else controls.current = c;
      })
      .catch((e) => setError(`เปิดกล้องไม่ได้: ${e?.message ?? e}`));
    return () => {
      cancelled = true;
      controls.current?.stop();
    };
  }, []);

  if (error) return <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{error}</div>;
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline />
      <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
    </div>
  );
}
