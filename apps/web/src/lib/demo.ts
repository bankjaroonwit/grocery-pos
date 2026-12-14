/**
 * โหมดเดโม (build สำหรับ GitHub Pages): ไม่มีเครื่อง Server
 * โหลด backend ตัวจริงของระบบ (โค้ด API + PostgreSQL แบบ WebAssembly) มารันในเบราว์เซอร์
 * ข้อมูลทั้งหมดเก็บใน IndexedDB ของเบราว์เซอร์เครื่องนั้นเท่านั้น
 */
export const DEMO = import.meta.env.VITE_DEMO === '1';

interface DemoBackend {
  init: (onStatus?: (msg: string) => void) => Promise<void>;
  handle: (method: string, url: string, body: unknown) => Promise<{ status: number; headers: Record<string, string>; body: string | Uint8Array | null }>;
  uploadUrl: (rel: string) => string;
  DEMO_PASSWORD: string;
}

let backend: DemoBackend | null = null;
let loading: Promise<DemoBackend> | null = null;

export function loadBackend(): Promise<DemoBackend> {
  loading ??= import(/* @vite-ignore */ `${import.meta.env.BASE_URL}demo-backend/backend.js`).then((m: DemoBackend) => (backend = m));
  return loading;
}

const RESET_FLAG = 'gpos-demo-reset';
const DB_NAME = '/pglite/grocery-pos-demo';

/** ถือ lock ตลอดอายุแท็บ: PGlite บน IndexedDB เปิดพร้อมกันหลายแท็บไม่ได้ (ข้อมูลอาจเสีย) */
function holdTabLock(): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    void navigator.locks.request('grocery-pos-demo-tab', { ifAvailable: true }, (lock) => {
      resolve(!!lock);
      return lock ? new Promise<void>(() => undefined) : undefined;
    });
  });
}

export async function bootDemo(onStatus: (msg: string) => void) {
  if (!(await holdTabLock())) throw new Error('เดโมเปิดอยู่ในอีกแท็บหนึ่ง ปิดแท็บนั้นก่อนแล้วโหลดหน้านี้ใหม่ (เปิดได้ทีละแท็บ)');
  if (localStorage.getItem(RESET_FLAG)) {
    // ลบฐานข้อมูลก่อนโหลด backend (ตอนนี้ยังไม่มีใครเปิดฐานข้อมูลค้างไว้)
    onStatus('กำลังล้างข้อมูลเดโม…');
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
    localStorage.clear();
  }
  onStatus('กำลังโหลดระบบ…');
  const b = await loadBackend();
  await b.init(onStatus);
}

export async function demoFetch(method: string, url: string, body: unknown): Promise<Response> {
  const b = await loadBackend();
  const r = await b.handle(method, url, body);
  const noBody = r.status === 204 || r.status === 304;
  return new Response(noBody ? null : (r.body as BodyInit | null), { status: r.status, headers: r.headers });
}

/** URL ของไฟล์ที่อัปโหลด (รูปสินค้า โลโก้ หลักฐาน) */
export function uploadUrl(rel: string): string {
  if (!DEMO) return `/uploads/${rel}`;
  return backend?.uploadUrl(rel) ?? '';
}

export const demoPassword = () => backend?.DEMO_PASSWORD ?? '';

/** ล้างข้อมูลเดโมทั้งหมด: ตั้งธงแล้วโหลดหน้าใหม่ ฐานข้อมูลจะถูกลบก่อน backend เปิดใช้ */
export function resetDemo() {
  localStorage.setItem(RESET_FLAG, '1');
  location.href = import.meta.env.BASE_URL;
}
