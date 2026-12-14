/**
 * Express ขนาดเล็กสำหรับรันโค้ด route ของ server ในเบราว์เซอร์ (โหมดเดโม)
 * รองรับเท่าที่ server ใช้: Router, use/get/post/put/patch/delete, :params, error middleware,
 * async handler (แบบ Express 5), req/res พื้นฐาน, cookie
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Next = (err?: unknown) => void;
type Handler = (...args: any[]) => any;

interface Layer {
  method: string | null; // null = use()
  path: string;
  regex: RegExp;
  keys: string[];
  handlers: Handler[];
}

function compile(path: string, prefix: boolean): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const clean = path === '/' ? '' : path.replace(/\/$/, '');
  const src = clean
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${src}${prefix ? '(?=/|$)' : '/?$'}`, 'i'), keys };
}

export interface Router extends Handler {
  stack: Layer[];
  use: (...args: any[]) => Router;
  get: (path: string, ...h: Handler[]) => Router;
  post: (path: string, ...h: Handler[]) => Router;
  put: (path: string, ...h: Handler[]) => Router;
  patch: (path: string, ...h: Handler[]) => Router;
  delete: (path: string, ...h: Handler[]) => Router;
  set: (...a: any[]) => Router;
  disable: (...a: any[]) => Router;
  handle: (req: any, res: any, done: Next) => void;
}

export function Router(): Router {
  const stack: Layer[] = [];
  const router = ((req: any, res: any, next: Next) => router.handle(req, res, next)) as Router;
  router.stack = stack;
  const add = (method: string | null, path: string, handlers: Handler[]) => {
    const { regex, keys } = compile(path, method === null);
    stack.push({ method, path, regex, keys, handlers: handlers.flat() });
    return router;
  };
  router.use = (...args: any[]) => (typeof args[0] === 'string' ? add(null, args[0], args.slice(1)) : add(null, '/', args));
  for (const m of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    (router as any)[m] = (path: string | RegExp, ...h: Handler[]) => (typeof path === 'string' ? add(m.toUpperCase(), path, h) : router);
  }
  router.set = () => router;
  router.disable = () => router;

  router.handle = (req, res, done) => {
    let i = 0;
    const basePath: string = req.path;
    const baseUrl: string = req.baseUrl;
    const next: Next = (err) => {
      req.path = basePath;
      req.baseUrl = baseUrl;
      if (res.finished) return;
      const layer = stack[i++];
      if (!layer) return done(err);
      const m = layer.regex.exec(basePath);
      if (!m) return next(err);
      if (layer.method && layer.method !== req.method && !(layer.method === 'GET' && req.method === 'HEAD')) return next(err);
      const params: Record<string, string> = {};
      layer.keys.forEach((k, idx) => (params[k] = decodeURIComponent(m[idx + 1])));
      req.params = { ...req.params, ...params };
      if (layer.method === null) {
        // ตัด prefix ให้ sub-router
        const rest = basePath.slice(m[0].length) || '/';
        req.path = rest.startsWith('/') ? rest : '/' + rest;
        req.baseUrl = baseUrl + m[0];
      }
      runHandlers(layer.handlers, req, res, err, (e) => {
        req.path = basePath;
        req.baseUrl = baseUrl;
        next(e);
      });
    };
    next();
  };
  return router;
}

function runHandlers(handlers: Handler[], req: any, res: any, err: unknown, out: Next) {
  let j = 0;
  const step: Next = (e) => {
    if (res.finished) return;
    const h = handlers[j++];
    if (!h) return out(e);
    const isErrorHandler = h.length === 4;
    if ((e !== undefined && e !== null) !== isErrorHandler) return step(e);
    try {
      const r = isErrorHandler ? h(e, req, res, step) : h(req, res, step);
      if (r && typeof r.then === 'function') r.then(undefined, (x: unknown) => step(x ?? new Error('Rejected')));
    } catch (x) {
      step(x);
    }
  };
  step(err);
}

export class DemoResponse {
  statusCode = 200;
  headers: Record<string, string> = {};
  body: string | Uint8Array | null = null;
  finished = false;
  headersSent = false;
  locals: Record<string, unknown> = {};
  constructor(private cookies: Map<string, string>, private resolve: () => void) {}
  status(code: number) {
    this.statusCode = code;
    return this;
  }
  sendStatus(code: number) {
    this.statusCode = code;
    return this.end();
  }
  setHeader(k: string, v: string) {
    this.headers[k.toLowerCase()] = String(v);
    return this;
  }
  set(k: string, v: string) {
    return this.setHeader(k, v);
  }
  header(k: string, v: string) {
    return this.setHeader(k, v);
  }
  getHeader(k: string) {
    return this.headers[k.toLowerCase()];
  }
  type(t: string) {
    return this.setHeader('content-type', t);
  }
  cookie(name: string, value: string) {
    this.cookies.set(name, value);
    return this;
  }
  clearCookie(name: string) {
    this.cookies.delete(name);
    return this;
  }
  json(obj: unknown) {
    if (!this.headers['content-type']) this.setHeader('content-type', 'application/json; charset=utf-8');
    this.body = obj === undefined ? '' : JSON.stringify(obj);
    return this.end();
  }
  send(body: unknown) {
    if (body instanceof Uint8Array) this.body = body;
    else if (typeof body === 'string') this.body = body;
    else if (body === undefined || body === null) this.body = '';
    else return this.json(body);
    return this.end();
  }
  end(chunk?: string | Uint8Array) {
    if (this.finished) return this;
    if (chunk !== undefined) this.body = chunk;
    this.finished = true;
    this.headersSent = true;
    this.resolve();
    return this;
  }
  download() {
    throw Object.assign(new Error('ดาวน์โหลดไฟล์จากเครื่อง Server ไม่ได้ในโหมดเดโม'), { status: 400 });
  }
  sendFile() {
    return this.download();
  }
}

export interface DemoRequestInit {
  method: string;
  url: string;
  body: unknown;
  cookies: Map<string, string>;
  headers: Record<string, string>;
}

/** ส่งคำขอเข้า app (Router หลัก) แล้วรอจนได้คำตอบ */
export function dispatch(app: Router, init: DemoRequestInit): Promise<DemoResponse> {
  return new Promise((resolve) => {
    const u = new URL(init.url, 'http://demo.local');
    const query: Record<string, string | string[]> = {};
    u.searchParams.forEach((v, k) => {
      const cur = query[k];
      query[k] = cur === undefined ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
    });
    const headers = Object.fromEntries(Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const req: any = {
      method: init.method.toUpperCase(),
      url: u.pathname + u.search,
      originalUrl: u.pathname + u.search,
      path: u.pathname,
      baseUrl: '',
      params: {},
      query,
      body: init.body ?? {},
      cookies: Object.fromEntries(init.cookies),
      headers,
      ip: '127.0.0.1',
      protocol: 'https',
      hostname: 'demo.local',
      get: (name: string) => headers[name.toLowerCase()],
      header: (name: string) => headers[name.toLowerCase()],
    };
    const res = new DemoResponse(init.cookies, () => resolve(res));
    app.handle(req, res, (err) => {
      if (res.finished) return;
      if (err) {
        console.error('[demo] unhandled', err);
        res.status(500).json({ error: { code: 'INTERNAL', message: 'เกิดข้อผิดพลาดภายในระบบ' } });
      } else {
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'ไม่พบ API' } });
      }
    });
  });
}

function express(): Router {
  return Router();
}
const passthrough = () => (_req: unknown, _res: unknown, next: Next) => next();
express.Router = Router;
express.json = passthrough;
express.urlencoded = passthrough;
express.static = passthrough;

export default express;
export type Request = any;
export type Response = any;
export type NextFunction = Next;
