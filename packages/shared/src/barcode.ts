/** คำนวณ check digit ของ EAN-13 จาก 12 หลักแรก */
export function ean13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error('ต้องเป็นตัวเลข 12 หลัก');
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (s % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/** บาร์โค้ดภายในร้าน: prefix 20-29 (GS1 สงวนไว้ใช้ภายใน) + เลขลำดับ 10 หลัก + check digit */
export function internalEan13(seq: number, prefix = '20'): string {
  const body = prefix + String(seq).padStart(10, '0');
  if (body.length !== 12) throw new Error('เลขลำดับบาร์โค้ดเกินช่วง');
  return body + ean13CheckDigit(body);
}

/** ทำความสะอาดข้อความจากเครื่องสแกน (ตัดช่องว่าง/อักขระควบคุม) */
export function normalizeBarcode(raw: string): string {
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}
