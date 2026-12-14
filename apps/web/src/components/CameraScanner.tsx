import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';

/**
 * สแกนบาร์โค้ดด้วยกล้อง (มือถือ/แท็บเล็ต) — ไม่ต้องติดตั้งแอป
 * หมายเหตุ: เบราว์เซอร์อนุญาตกล้องเฉพาะ HTTPS หรือ localhost → เข้าระบบผ่าน https:// (Caddy/Tailscale)
 *
 * ทำให้อ่านติดง่ายขึ้น:
 *  1. ใช้ BarcodeDetector ของเบราว์เซอร์ถ้ามี (Chrome Android/ChromeOS/macOS — เร็วและแม่นกว่า) ไม่งั้นใช้ ZXing
 *  2. ขอภาพความละเอียดสูง (HD) + โฟกัสอัตโนมัติต่อเนื่อง ถ้ากล้องรองรับ
 *  3. อ่านเฉพาะรูปแบบบาร์โค้ดสินค้า + โหมดอ่านละเอียด (TRY_HARDER)
 *  4. ปุ่มไฟฉาย ถ้ากล้องรองรับ
 */

// ชนิดของ BarcodeDetector / ความสามารถกล้องที่ lib.dom ยังไม่มี
interface DetectedBarcode { rawValue: string }
interface BarcodeDetectorLike { detect(source: CanvasImageSource): Promise<DetectedBarcode[]> }
interface BarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}
type ExtCapabilities = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];
const ZXING_FORMATS = [
  BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.QR_CODE,
];

async function nativeDetector(): Promise<BarcodeDetectorLike | null> {
  const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    const supported = (await Ctor.getSupportedFormats?.()) ?? [];
    const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
    if (!formats.includes('ean_13')) return null; // บางเครื่องมี API แต่ไม่มีตัวอ่านจริง
    return new Ctor({ formats });
  } catch {
    return null;
  }
}

export function CameraScanner({ onDetected, paused }: { onDetected: (code: string) => void; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const cb = useRef(onDetected);
  cb.current = onDetected;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [error, setError] = useState('');
  const [hasTorch, setHasTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('เบราว์เซอร์ไม่อนุญาตให้ใช้กล้องผ่านการเชื่อมต่อนี้ กรุณาเปิดระบบผ่าน https:// (ดูคู่มือการเชื่อมต่อมือถือ) หรือพิมพ์บาร์โค้ดเอง');
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    let zx: IScannerControls | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const found = (code: string) => {
      if (!code || pausedRef.current) return;
      const now = Date.now();
      // กันอ่านซ้ำตัวเดิมรัว ๆ ภายใน 1.5 วินาที
      if (code === last.current.code && now - last.current.at < 1500) return;
      last.current = { code, at: now };
      navigator.vibrate?.(60);
      cb.current(code);
    };

    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (cancelled) return stream.getTracks().forEach((t) => t.stop());
      const t = stream.getVideoTracks()[0];
      track.current = t;
      const caps = (t.getCapabilities?.() ?? {}) as ExtCapabilities;
      if (caps.focusMode?.includes('continuous')) {
        await t.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => {});
      }
      setHasTorch(!!caps.torch);

      const v = video.current!;
      const detector = await nativeDetector();
      if (cancelled) return;
      if (detector) {
        v.srcObject = stream;
        await v.play().catch(() => {});
        const loop = async () => {
          if (cancelled) return;
          if (!pausedRef.current && v.readyState >= 2) {
            try {
              const codes = await detector.detect(v);
              if (codes[0]) found(codes[0].rawValue);
            } catch { /* เฟรมเสีย ข้ามไป */ }
          }
          timer = setTimeout(loop, 80);
        };
        loop();
      } else {
        const hints = new Map<DecodeHintType, unknown>([
          [DecodeHintType.POSSIBLE_FORMATS, ZXING_FORMATS],
          [DecodeHintType.TRY_HARDER, true],
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 80 });
        zx = await reader.decodeFromStream(stream, v, (result) => { if (result) found(result.getText()); });
        if (cancelled) zx.stop();
      }
    })().catch((e) => { if (!cancelled) setError(`เปิดกล้องไม่ได้: ${e?.message ?? e}`); });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      zx?.stop();
      stream?.getTracks().forEach((t) => t.stop());
      track.current = null;
    };
  }, []);

  const toggleTorch = async () => {
    const next = !torchOn;
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setHasTorch(false);
    }
  };

  if (error) return <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{error}</div>;
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline autoPlay />
      <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
      <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-xs text-white/80">
        ถือห่าง 10–20 ซม. ให้บาร์โค้ดทับเส้นแดง
      </div>
      {hasTorch && (
        <button
          type="button"
          onClick={toggleTorch}
          className={`absolute right-2 top-2 rounded-full px-3 py-1.5 text-sm font-medium shadow ${torchOn ? 'bg-yellow-300 text-slate-900' : 'bg-white/90 text-slate-800'}`}
        >
          {torchOn ? '🔦 ปิดไฟ' : '🔦 เปิดไฟ'}
        </button>
      )}
    </div>
  );
}
