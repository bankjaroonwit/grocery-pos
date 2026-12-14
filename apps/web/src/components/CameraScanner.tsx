import { useEffect, useRef, useState } from 'react';

/**
 * สแกนบาร์โค้ดด้วยกล้อง (มือถือ/แท็บเล็ต) — ไม่ต้องติดตั้งแอป
 * หมายเหตุ: เบราว์เซอร์อนุญาตกล้องเฉพาะ HTTPS หรือ localhost → เข้าระบบผ่าน https:// (Caddy/Tailscale)
 *
 * ทำให้อ่านติดง่ายขึ้น:
 *  1. ใช้ BarcodeDetector ของเบราว์เซอร์ถ้ามี (Chrome Android) ไม่งั้นใช้ ZXing-C++ (WebAssembly)
 *     ซึ่งอ่านบาร์โค้ดที่เบลอ/เล็กได้ดีกว่า ZXing แบบ JavaScript — สำคัญกับ iPhone/Safari ที่ไม่มีตัวอ่านในตัว
 *     ไฟล์ .wasm เสิร์ฟจากระบบเอง (ไม่โหลดจาก CDN) จึงใช้ได้ทั้งออฟไลน์และในเดโม
 *  2. ขอภาพความละเอียดสูง (HD) + โฟกัสอัตโนมัติต่อเนื่อง ถ้ากล้องรองรับ
 *  3. ซูม 2 เท่าเป็นค่าเริ่มต้นถ้ากล้องรองรับ — iPhone รุ่นใหม่โฟกัสใกล้ไม่ได้ ต้องถือห่างแล้วซูมแทน
 *  4. ปุ่มไฟฉาย ถ้ากล้องรองรับ
 *  5. สลับอ่านทั้งภาพ กับตัดกลางภาพแล้วขยาย 2 เท่า (บาร์โค้ดเล็ก/ไกล)
 */

interface DetectedBarcode { rawValue: string }
interface Detector { detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<DetectedBarcode[]> }
interface DetectorCtor {
  new (opts?: { formats?: string[] }): Detector;
  getSupportedFormats?: () => Promise<readonly string[]>;
}
type ExtCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  focusMode?: string[];
  zoom?: { min: number; max: number; step?: number };
};

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

async function makeDetector(): Promise<Detector> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (Native) {
    try {
      const supported = (await Native.getSupportedFormats?.()) ?? [];
      const formats = FORMATS.filter((f) => supported.includes(f));
      if (formats.includes('ean_13')) return new Native({ formats });
    } catch { /* ใช้ตัวสำรองด้านล่าง */ }
  }
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
  });
  return new BarcodeDetector({ formats: FORMATS as never[] }) as unknown as Detector;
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
  const [zoomSteps, setZoomSteps] = useState<number[]>([]);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('เบราว์เซอร์ไม่อนุญาตให้ใช้กล้องผ่านการเชื่อมต่อนี้ กรุณาเปิดระบบผ่าน https:// (ดูคู่มือการเชื่อมต่อมือถือ) หรือพิมพ์บาร์โค้ดเอง');
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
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
      const [s, detector] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        }),
        makeDetector(),
      ]);
      stream = s;
      if (cancelled) return s.getTracks().forEach((t) => t.stop());
      const t = s.getVideoTracks()[0];
      track.current = t;
      const caps = (t.getCapabilities?.() ?? {}) as ExtCapabilities;
      const advanced: Record<string, unknown>[] = [];
      if (caps.focusMode?.includes('continuous')) advanced.push({ focusMode: 'continuous' });
      if (caps.zoom && caps.zoom.max >= 1.5) {
        const steps = [1, 2, 3].filter((z) => z >= caps.zoom!.min && z <= caps.zoom!.max);
        const start = steps.includes(2) ? 2 : 1;
        setZoomSteps(steps);
        setZoom(start);
        advanced.push({ zoom: start });
      }
      for (const a of advanced) await t.applyConstraints({ advanced: [a as MediaTrackConstraintSet] }).catch(() => {});
      setHasTorch(!!caps.torch);

      const v = video.current!;
      v.srcObject = s;
      await v.play().catch(() => {});
      // สลับ 2 แบบทุกเฟรม: ทั้งภาพ / ตัดกลางภาพ (แนวเส้นแดง) แล้วขยาย 2 เท่า
      // — ช่วยตอนบาร์โค้ดเล็กในภาพ (ทดสอบกับภาพจำลอง เบลอ/เอียง/noise: อ่านได้ 37/64 เทียบตัวเดิม 30/64)
      const crop = document.createElement('canvas');
      const cctx = crop.getContext('2d', { willReadFrequently: true })!;
      let frame = 0;
      const loop = async () => {
        if (cancelled) return;
        if (!pausedRef.current && v.readyState >= 2 && v.videoWidth > 0) {
          try {
            let source: HTMLVideoElement | HTMLCanvasElement = v;
            if (frame++ % 2 === 1) {
              const cw = v.videoWidth * 0.625;
              const ch = v.videoHeight * 0.5;
              const scale = Math.min(2, 2000 / cw);
              crop.width = Math.round(cw * scale);
              crop.height = Math.round(ch * scale);
              cctx.imageSmoothingQuality = 'high';
              cctx.drawImage(v, (v.videoWidth - cw) / 2, (v.videoHeight - ch) / 2, cw, ch, 0, 0, crop.width, crop.height);
              source = crop;
            }
            const codes = await detector.detect(source);
            if (codes[0]) found(codes[0].rawValue);
          } catch { /* เฟรมเสีย ข้ามไป */ }
        }
        timer = setTimeout(loop, 40);
      };
      loop();
    })().catch((e) => { if (!cancelled) setError(`เปิดกล้องไม่ได้: ${e?.message ?? e}`); });

    return () => {
      cancelled = true;
      clearTimeout(timer);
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

  const changeZoom = async (z: number) => {
    try {
      await track.current?.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] });
      setZoom(z);
    } catch { /* กล้องไม่ยอม ใช้ค่าเดิม */ }
  };

  if (error) return <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800">{error}</div>;
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline autoPlay />
      <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
      <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-xs text-white/90 drop-shadow">
        {zoom > 1 ? 'ถือห่างประมาณ 20–30 ซม. ให้ภาพคมก่อน แล้วให้บาร์โค้ดทับเส้นแดง' : 'ถือห่าง 10–20 ซม. ให้บาร์โค้ดทับเส้นแดง'}
      </div>
      <div className="absolute right-2 top-2 flex gap-1.5">
        {zoomSteps.length > 1 &&
          zoomSteps.map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => changeZoom(z)}
              className={`rounded-full px-2.5 py-1.5 text-sm font-medium shadow ${zoom === z ? 'bg-yellow-300 text-slate-900' : 'bg-white/90 text-slate-800'}`}
            >
              {z}x
            </button>
          ))}
        {hasTorch && (
          <button
            type="button"
            onClick={toggleTorch}
            className={`rounded-full px-3 py-1.5 text-sm font-medium shadow ${torchOn ? 'bg-yellow-300 text-slate-900' : 'bg-white/90 text-slate-800'}`}
          >
            {torchOn ? '🔦 ปิดไฟ' : '🔦 เปิดไฟ'}
          </button>
        )}
      </div>
    </div>
  );
}
