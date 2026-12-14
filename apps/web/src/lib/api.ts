/** API client: ส่ง cookie session + header กัน CSRF ทุกครั้ง */
import { DEMO, demoFetch } from './demo';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}
/** เชื่อมต่อ server ไม่ได้ (server ดับ/เครือข่ายขาด) — ต่างจาก ApiError ที่ server ตอบกลับมา */
export class NetworkError extends Error {
  constructor(message = 'เชื่อมต่อเครื่อง Server ไม่ได้') {
    super(message);
  }
}

type Json = Record<string, unknown> | unknown[] | undefined;

export async function api<T = unknown>(method: string, url: string, body?: Json | FormData, opts: { timeoutMs?: number } = {}): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  let res: Response;
  try {
    res = DEMO
      ? await demoFetch(method, url, isForm || body === undefined ? body : JSON.parse(JSON.stringify(body)))
      : await fetch(`/api${url}`, {
      method,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'grocery-pos', ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30000),
    });
  } catch {
    throw new NetworkError();
  }
  if ([502, 503, 504].includes(res.status)) throw new NetworkError('Server ไม่พร้อมให้บริการ');
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const e = (data as { error?: { code: string; message: string; details?: unknown } })?.error;
    if (res.status === 401 && url !== '/auth/login' && url !== '/auth/me') window.dispatchEvent(new Event('auth:expired'));
    throw new ApiError(res.status, e?.code ?? 'ERROR', e?.message ?? `เกิดข้อผิดพลาด (${res.status})`, e?.details);
  }
  return data as T;
}

export const get = <T = unknown>(url: string) => api<T>('GET', url);
export const post = <T = unknown>(url: string, body?: Json | FormData) => api<T>('POST', url, body);
export const put = <T = unknown>(url: string, body?: Json) => api<T>('PUT', url, body);
export const del = <T = unknown>(url: string) => api<T>('DELETE', url);

export function qs(params: Record<string, string | number | boolean | undefined | null>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError || e instanceof NetworkError) return e.message;
  if (e instanceof Error) return e.message;
  return 'เกิดข้อผิดพลาด';
}

/** ดาวน์โหลดไฟล์รายงาน (CSV/XLSX) */
export function downloadUrl(url: string) {
  if (DEMO) {
    void demoFetch('GET', url, undefined).then(async (res) => {
      if (!res.ok) return alert('ดาวน์โหลดไม่สำเร็จ');
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'export';
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = href;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    });
    return;
  }
  const a = document.createElement('a');
  a.href = `/api${url}`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
