/** โมดูลที่ใช้ไม่ได้ในเบราว์เซอร์ (net/zlib/readline) — ใช้เฉพาะงานพิมพ์ LAN และไฟล์สำรอง */
const fail = () => {
  throw new Error('ฟีเจอร์นี้ใช้ได้เฉพาะในระบบจริงที่ติดตั้งในร้าน (ไม่รองรับในเดโม)');
};
export const createConnection = fail;
export const createGzip = fail;
export const createGunzip = fail;
export const gzipSync = fail;
export const gunzipSync = fail;
export const createInterface = fail;
export default { createConnection, createGzip, createGunzip, gzipSync, gunzipSync, createInterface };
