/**
 * สร้าง PromptPay QR payload ตามมาตรฐาน EMVCo (Thai QR Payment)
 * หมายเหตุ: ระบบ "ไม่" ตรวจสอบการโอนอัตโนมัติ พนักงานต้องตรวจสลิปและกดยืนยันเอง
 */
function tlv(id: string, value: string): string {
  return id + value.length.toString().padStart(2, '0') + value;
}

export function crc16ccitt(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function normalizePromptPayId(id: string): { type: '01' | '02' | '03'; value: string } {
  const digits = id.replace(/\D/g, '');
  if (digits.length === 13) return { type: '02', value: digits }; // เลขบัตรประชาชน/เลขผู้เสียภาษี
  if (digits.length === 15) return { type: '03', value: digits }; // e-Wallet
  if (digits.length === 10 && digits.startsWith('0')) {
    return { type: '01', value: ('0000000000000' + '66' + digits.slice(1)).slice(-13) };
  }
  throw new Error('รูปแบบ PromptPay ID ไม่ถูกต้อง (ต้องเป็นเบอร์โทร 10 หลัก หรือเลข 13 หลัก)');
}

export function promptPayPayload(promptPayId: string, amount?: string | number | null): string {
  const { type, value } = normalizePromptPayId(promptPayId);
  const hasAmount = amount !== undefined && amount !== null && Number(amount) > 0;
  const merchant = tlv('00', 'A000000677010111') + tlv(type, value);
  let payload =
    tlv('00', '01') +
    tlv('01', hasAmount ? '12' : '11') +
    tlv('29', merchant) +
    tlv('53', '764') +
    (hasAmount ? tlv('54', Number(amount).toFixed(2)) : '') +
    tlv('58', 'TH');
  payload += '6304';
  return payload + crc16ccitt(payload);
}
