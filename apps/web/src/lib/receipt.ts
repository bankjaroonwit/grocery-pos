import QRCode from 'qrcode';
import { formatBaht, formatQty, promptPayPayload } from '@grocery-pos/shared';
import type { Settings } from './context';
import { post } from './api';
import { fmtDateTime } from './format';
import { uploadUrl } from './demo';

/**
 * ระบบพิมพ์ใบเสร็จ
 * - โครงสร้างใบเสร็จเป็น "บรรทัด" ชุดเดียว แล้ววาดได้ 2 แบบ:
 *   1) HTML → window.print() (โหมด BROWSER ใช้ได้กับเครื่องพิมพ์ที่ติดตั้งไดรเวอร์ใน Windows)
 *   2) Canvas → ภาพขาวดำ → ESC/POS raster (GS v 0) → ส่งผ่าน server ไปเครื่องพิมพ์ LAN หรือ Print Agent
 *      วิธีภาพทำให้ภาษาไทยถูกต้องทุกเครื่องโดยไม่ต้องพึ่ง code page ของเครื่องพิมพ์
 */
export type Line =
  | { t: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; size?: 'sm' | 'md' | 'lg' }
  | { t: 'lr'; left: string; right: string; bold?: boolean; size?: 'sm' | 'md' | 'lg' }
  | { t: 'hr' }
  | { t: 'img'; src: string; width: number }
  | { t: 'feed'; n: number };

export interface ReceiptSale {
  saleNo: string;
  soldAt: string;
  status?: string;
  cashierName?: string;
  customer?: { name: string; phone?: string | null } | null;
  items: { productName: string; unitName: string; qty: string; unitPrice: string; lineDiscount: string; lineTotal: string; promotionName?: string | null }[];
  subtotal: string;
  lineDiscountTotal: string;
  billDiscount: string;
  total: string;
  payments: { method: string; amount: string; voidedAt?: string | null }[];
  creditAmount: string;
  cashTendered: string;
  changeAmount: string;
  receivable?: { dueDate: string; balance: string } | null;
}

function header(settings: Settings, title: string): Line[] {
  const s = settings.shop;
  const lines: Line[] = [];
  if (settings.printing.showLogo && s.logoPath) lines.push({ t: 'img', src: uploadUrl(s.logoPath), width: 0.45 });
  lines.push({ t: 'text', text: s.name || 'ร้านค้า', align: 'center', bold: true, size: 'lg' });
  if (s.branch) lines.push({ t: 'text', text: s.branch, align: 'center' });
  if (s.address) lines.push({ t: 'text', text: s.address, align: 'center', size: 'sm' });
  if (s.phone) lines.push({ t: 'text', text: `โทร ${s.phone}`, align: 'center', size: 'sm' });
  if (s.taxId) lines.push({ t: 'text', text: `เลขประจำตัวผู้เสียภาษี ${s.taxId}`, align: 'center', size: 'sm' });
  if (s.receiptHeader) lines.push({ t: 'text', text: s.receiptHeader, align: 'center', size: 'sm' });
  lines.push({ t: 'hr' }, { t: 'text', text: title, align: 'center', bold: true });
  return lines;
}

export function saleReceiptLines(sale: ReceiptSale, settings: Settings, opts: { copy?: boolean } = {}): Line[] {
  const L: Line[] = header(settings, opts.copy ? 'ใบเสร็จรับเงิน (สำเนา)' : 'ใบเสร็จรับเงิน');
  if (sale.status === 'VOIDED') L.push({ t: 'text', text: '*** บิลนี้ถูกยกเลิก ***', align: 'center', bold: true });
  L.push({ t: 'lr', left: `เลขที่ ${sale.saleNo}`, right: '', size: 'sm' });
  L.push({ t: 'lr', left: fmtDateTime(sale.soldAt), right: sale.cashierName ? `พนักงาน ${sale.cashierName}` : '', size: 'sm' });
  if (sale.customer) L.push({ t: 'text', text: `ลูกค้า: ${sale.customer.name}${sale.customer.phone ? ` (${sale.customer.phone})` : ''}`, size: 'sm' });
  L.push({ t: 'hr' });
  for (const it of sale.items) {
    L.push({ t: 'text', text: it.productName });
    L.push({ t: 'lr', left: `  ${formatQty(it.qty)} ${it.unitName} x ${formatBaht(it.unitPrice)}`, right: formatBaht(Number(it.lineTotal) + Number(it.lineDiscount)), size: 'sm' });
    if (Number(it.lineDiscount) > 0) L.push({ t: 'lr', left: `  ส่วนลด${it.promotionName ? ` (${it.promotionName})` : ''}`, right: `-${formatBaht(it.lineDiscount)}`, size: 'sm' });
  }
  L.push({ t: 'hr' });
  L.push({ t: 'lr', left: 'รวม', right: formatBaht(sale.subtotal) });
  const disc = Number(sale.lineDiscountTotal) + Number(sale.billDiscount);
  if (disc > 0) L.push({ t: 'lr', left: 'ส่วนลด', right: `-${formatBaht(disc)}` });
  L.push({ t: 'lr', left: 'ยอดสุทธิ', right: formatBaht(sale.total), bold: true, size: 'lg' });
  if (settings.tax.vatRegistered && settings.tax.pricesIncludeVat) {
    const vat = (Number(sale.total) * settings.tax.vatRate) / (100 + settings.tax.vatRate);
    L.push({ t: 'lr', left: `(รวม VAT ${settings.tax.vatRate}%)`, right: formatBaht(vat.toFixed(2)), size: 'sm' });
  }
  L.push({ t: 'hr' });
  const cash = sale.payments.filter((p) => p.method === 'CASH' && !p.voidedAt).reduce((a, p) => a + Number(p.amount), 0);
  for (const p of sale.payments.filter((x) => x.method === 'TRANSFER' && !x.voidedAt)) L.push({ t: 'lr', left: 'โอนเงิน', right: formatBaht(p.amount) });
  if (Number(sale.cashTendered) > 0) {
    L.push({ t: 'lr', left: 'รับเงินสด', right: formatBaht(sale.cashTendered) });
    L.push({ t: 'lr', left: 'เงินทอน', right: formatBaht(sale.changeAmount), bold: true });
  } else if (cash > 0) L.push({ t: 'lr', left: 'เงินสด', right: formatBaht(cash) });
  if (Number(sale.creditAmount) > 0) {
    L.push({ t: 'lr', left: 'ค้างชำระ (ขายเชื่อ)', right: formatBaht(sale.creditAmount), bold: true });
    if (sale.receivable) L.push({ t: 'text', text: `ครบกำหนดชำระ ${sale.receivable.dueDate.slice(0, 10)}`, size: 'sm' });
  }
  L.push({ t: 'hr' });
  if (settings.shop.receiptFooter) L.push({ t: 'text', text: settings.shop.receiptFooter, align: 'center' });
  L.push({ t: 'feed', n: 3 });
  return L;
}

export interface DebtReceipt {
  receiptNo: string;
  createdAt: string;
  method: string;
  amount: string;
  reference?: string | null;
  customer: { name: string; phone?: string | null } | null;
  receiverName: string;
  outstandingAfter: string;
  receivableTxns: { amount: string; receivable: { sale: { saleNo: string } } }[];
}

export function debtReceiptLines(r: DebtReceipt, settings: Settings): Line[] {
  const L = header(settings, 'ใบเสร็จรับชำระหนี้');
  L.push({ t: 'lr', left: `เลขที่ ${r.receiptNo}`, right: '', size: 'sm' }, { t: 'lr', left: fmtDateTime(r.createdAt), right: `ผู้รับ ${r.receiverName}`, size: 'sm' });
  if (r.customer) L.push({ t: 'text', text: `ลูกค้า: ${r.customer.name}`, size: 'sm' });
  L.push({ t: 'hr' });
  for (const t of r.receivableTxns) L.push({ t: 'lr', left: `ชำระบิล ${t.receivable.sale.saleNo}`, right: formatBaht(Math.abs(Number(t.amount))) });
  L.push({ t: 'hr' }, { t: 'lr', left: `รับชำระ (${r.method === 'CASH' ? 'เงินสด' : 'โอน'})`, right: formatBaht(r.amount), bold: true, size: 'lg' });
  L.push({ t: 'lr', left: 'ยอดค้างคงเหลือ', right: formatBaht(r.outstandingAfter) }, { t: 'hr' }, { t: 'text', text: 'ขอบคุณค่ะ/ครับ', align: 'center' }, { t: 'feed', n: 3 });
  return L;
}

export function testLines(settings: Settings): Line[] {
  return [
    ...header(settings, 'ทดสอบการพิมพ์'),
    { t: 'text', text: 'ภาษาไทย: กขคง ก่ก้ก๊ก๋ ปลาทู น้ำปลา ไข่ไก่' },
    { t: 'text', text: 'English 0123456789 ฿1,234.50' },
    { t: 'lr', left: 'ซ้าย', right: 'ขวา' },
    { t: 'lr', left: 'ตัวหนา', right: '999.99', bold: true, size: 'lg' },
    { t: 'text', text: `ขนาดกระดาษ ${settings.printing.paperWidth} มม. โหมด ${settings.printing.mode}`, size: 'sm' },
    { t: 'hr' },
    { t: 'feed', n: 3 },
  ];
}

// ───────── HTML renderer (BROWSER) ─────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function linesToHtml(lines: Line[], paperWidth: 58 | 80): string {
  const fs = { sm: '11px', md: '13px', lg: '16px' };
  const body = lines
    .map((l) => {
      if (l.t === 'hr') return '<div style="border-top:1px dashed #000;margin:4px 0"></div>';
      if (l.t === 'feed') return `<div style="height:${l.n * 8}px"></div>`;
      if (l.t === 'img') return `<div style="text-align:center"><img src="${esc(l.src)}" style="max-width:${Math.round(l.width * 100)}%;filter:grayscale(1)"></div>`;
      const st = `font-size:${fs[l.size ?? 'md']};${l.bold ? 'font-weight:700;' : ''}`;
      if (l.t === 'text') return `<div style="${st}text-align:${l.align ?? 'left'};word-break:break-word">${esc(l.text)}</div>`;
      return `<div style="${st}display:flex;justify-content:space-between;gap:6px"><span>${esc(l.left)}</span><span style="white-space:nowrap">${esc(l.right)}</span></div>`;
    })
    .join('');
  const w = paperWidth === 58 ? '48mm' : '72mm';
  return `<style>@page{size:${paperWidth}mm auto;margin:0}</style><div style="width:${w};padding:2mm 3mm;font-family:Tahoma,'Noto Sans Thai',sans-serif;color:#000;line-height:1.35">${body}</div>`;
}

export async function printHtml(html: string) {
  const root = document.getElementById('print-root')!;
  root.innerHTML = html;
  const imgs = Array.from(root.querySelectorAll('img'));
  await Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))));
  window.print();
  setTimeout(() => (root.innerHTML = ''), 1000);
}

// ───────── Canvas → ESC/POS raster ─────────
async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function renderToCanvas(lines: Line[], paperWidth: 58 | 80): Promise<HTMLCanvasElement> {
  const W = paperWidth === 58 ? 384 : 576;
  const pad = 8;
  const sizes = { sm: 20, md: 24, lg: 32 };
  const font = (size: 'sm' | 'md' | 'lg' = 'md', bold = false) => `${bold ? 'bold ' : ''}${sizes[size]}px Tahoma, "Noto Sans Thai", sans-serif`;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 4000;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, canvas.height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'top';
  let y = pad;
  const wrap = (text: string, maxW: number) => {
    const out: string[] = [];
    let cur = '';
    // ตัดบรรทัดตามคำภาษาไทย (Intl.Segmenter) เพื่อไม่ให้สระ/วรรณยุกต์แยกจากพยัญชนะ
    const seg = new Intl.Segmenter('th', { granularity: 'word' });
    for (const { segment: ch } of seg.segment(text)) {
      if (ctx.measureText(cur + ch).width > maxW && cur) {
        out.push(cur);
        cur = ch;
      } else cur += ch;
    }
    if (cur) out.push(cur);
    return out.length ? out : [''];
  };
  for (const l of lines) {
    if (l.t === 'hr') {
      for (let x = pad; x < W - pad; x += 8) ctx.fillRect(x, y + 6, 4, 2);
      y += 14;
      continue;
    }
    if (l.t === 'feed') { y += l.n * 24; continue; }
    if (l.t === 'img') {
      const img = await loadImage(l.src);
      if (img) {
        const w = Math.round(W * l.width);
        const h = Math.round((img.height / img.width) * w);
        ctx.drawImage(img, (W - w) / 2, y, w, h);
        y += h + 6;
      }
      continue;
    }
    const size = l.size ?? 'md';
    ctx.font = font(size, l.bold);
    const lh = sizes[size] + 8;
    if (l.t === 'text') {
      for (const part of wrap(l.text, W - pad * 2)) {
        const w = ctx.measureText(part).width;
        const x = l.align === 'center' ? (W - w) / 2 : l.align === 'right' ? W - pad - w : pad;
        ctx.fillText(part, x, y);
        y += lh;
      }
    } else {
      const rw = ctx.measureText(l.right).width;
      const leftParts = wrap(l.left, W - pad * 2 - rw - 12);
      leftParts.forEach((p, i) => {
        ctx.fillText(p, pad, y);
        if (i === leftParts.length - 1) ctx.fillText(l.right, W - pad - rw, y);
        y += lh;
      });
    }
  }
  const out = document.createElement('canvas');
  out.width = W;
  out.height = Math.ceil(y + pad);
  out.getContext('2d')!.drawImage(canvas, 0, 0);
  return out;
}

/** แปลงภาพเป็นคำสั่ง ESC/POS: ESC @ (init) + GS v 0 (raster bit image) + ตัดกระดาษ */
export function canvasToEscPos(canvas: HTMLCanvasElement, opts: { cut?: boolean; openDrawer?: boolean } = {}): Uint8Array {
  const ctx = canvas.getContext('2d')!;
  const { width: W, height: H } = canvas;
  const data = ctx.getImageData(0, 0, W, H).data;
  const bytesPerRow = Math.ceil(W / 8);
  const chunks: number[] = [0x1b, 0x40];
  if (opts.openDrawer) chunks.push(0x1b, 0x70, 0x00, 0x19, 0xfa);
  // ส่งทีละแถบสูงไม่เกิน 255 จุด เพื่อรองรับเครื่องพิมพ์ทั่วไป
  for (let y0 = 0; y0 < H; y0 += 255) {
    const h = Math.min(255, H - y0);
    chunks.push(0x1d, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, h & 0xff, h >> 8);
    for (let y = y0; y < y0 + h; y++) {
      for (let bx = 0; bx < bytesPerRow; bx++) {
        let b = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          if (x >= W) continue;
          const i = (y * W + x) * 4;
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (data[i + 3] > 128 && lum < 140) b |= 0x80 >> bit;
        }
        chunks.push(b);
      }
    }
  }
  chunks.push(0x1b, 0x64, 0x03); // feed 3 lines
  if (opts.cut !== false) chunks.push(0x1d, 0x56, 0x42, 0x00); // partial cut
  return new Uint8Array(chunks);
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** พิมพ์ตามโหมดที่ตั้งค่าไว้ */
export async function printLines(lines: Line[], settings: Settings) {
  const p = settings.printing;
  if (p.mode === 'BROWSER') return printHtml(linesToHtml(lines, p.paperWidth));
  const canvas = await renderToCanvas(lines, p.paperWidth);
  const bytes = canvasToEscPos(canvas, { openDrawer: p.openCashDrawer });
  await post('/print/raw', { data: toBase64(bytes) });
}

export async function promptPayQrDataUrl(promptPayId: string, amount: string): Promise<string> {
  return QRCode.toDataURL(promptPayPayload(promptPayId, amount), { margin: 1, width: 280 });
}
