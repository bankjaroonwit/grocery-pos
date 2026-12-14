/** PostgreSQL ตัวจริง (คอมไพล์เป็น WebAssembly ด้วย PGlite) เก็บข้อมูลใน IndexedDB ของเบราว์เซอร์ */
import { PGlite } from '@electric-sql/pglite';

export const DEMO_DB_NAME = 'grocery-pos-demo';
const pgTrgm = { name: 'pg_trgm', setup: async () => ({ bundlePath: new URL('./pg_trgm.tar.gz', import.meta.url) }) };

export const pg = new PGlite(`idb://${DEMO_DB_NAME}`, { extensions: { pg_trgm: pgTrgm } });
