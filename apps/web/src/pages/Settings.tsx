import { useEffect, useRef, useState } from 'react';
import { put, post } from '../lib/api';
import { useApp, type Settings } from '../lib/context';
import { linesToHtml, printLines, saleReceiptLines, testLines, type ReceiptSale } from '../lib/receipt';
import { Page } from '../components/Layout';
import { AsyncButton, Field, PageHeader, Tabs, useToast } from '../components/ui';
import { uploadUrl } from '../lib/demo';

type Tab = 'shop' | 'tax' | 'printing' | 'inventory' | 'backup' | 'offline';

const SAMPLE: ReceiptSale = {
  saleNo: 'S261209-0001', soldAt: new Date().toISOString(), cashierName: 'ตัวอย่าง', customer: null,
  items: [
    { productName: 'น้ำดื่ม 600 มล.', unitName: 'ขวด', qty: '2', unitPrice: '7.00', lineDiscount: '0', lineTotal: '14.00' },
    { productName: 'ไข่ไก่ เบอร์ 2', unitName: 'แผง', qty: '1', unitPrice: '120.00', lineDiscount: '5.00', lineTotal: '115.00', promotionName: 'ลดพิเศษ' },
  ],
  subtotal: '134.00', lineDiscountTotal: '5.00', billDiscount: '0', total: '129.00', payments: [{ method: 'CASH', amount: '129.00' }], creditAmount: '0', cashTendered: '200.00', changeAmount: '71.00',
};

export function SettingsPage() {
  const { settings, reloadSettings } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('shop');
  const [s, setS] = useState<Settings | null>(settings);
  const logo = useRef<HTMLInputElement>(null);
  useEffect(() => setS(settings), [settings]);
  if (!s) return <Page>กำลังโหลด...</Page>;
  const upd = <K extends Tab>(k: K, patch: Partial<Settings[K]>) => setS({ ...s, [k]: { ...s[k], ...patch } });
  const save = async () => {
    await put(`/settings/${tab}`, s[tab]);
    await reloadSettings();
    toast.success('บันทึกการตั้งค่าแล้ว');
  };
  const uploadLogo = async () => {
    const f = logo.current?.files?.[0];
    if (!f) throw new Error('กรุณาเลือกไฟล์');
    const fd = new FormData();
    fd.append('logo', f);
    await post('/settings/logo', fd);
    await reloadSettings();
    toast.success('อัปโหลดโลโก้แล้ว');
  };
  return (
    <Page>
      <PageHeader title="ตั้งค่าระบบ" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'shop', label: 'ข้อมูลร้าน/ใบเสร็จ' }, { value: 'tax', label: 'ภาษี' }, { value: 'printing', label: 'เครื่องพิมพ์' }, { value: 'inventory', label: 'สต็อก/วันหมดอายุ' }, { value: 'backup', label: 'สำรองข้อมูล' }, { value: 'offline', label: 'ระบบ Offline' }]} />
      <div className="card max-w-3xl space-y-4 p-5">
        {tab === 'shop' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="ชื่อร้าน"><input className="input" value={s.shop.name} onChange={(e) => upd('shop', { name: e.target.value })} /></Field>
            <Field label="สาขา"><input className="input" value={s.shop.branch} onChange={(e) => upd('shop', { branch: e.target.value })} /></Field>
            <Field label="ที่อยู่" className="sm:col-span-2"><textarea className="input" rows={2} value={s.shop.address} onChange={(e) => upd('shop', { address: e.target.value })} /></Field>
            <Field label="เบอร์โทร"><input className="input" value={s.shop.phone} onChange={(e) => upd('shop', { phone: e.target.value })} /></Field>
            <Field label="เลขประจำตัวผู้เสียภาษี (ถ้ามี)"><input className="input" value={s.shop.taxId} onChange={(e) => upd('shop', { taxId: e.target.value })} /></Field>
            <Field label="PromptPay ID (เบอร์โทร/เลข 13 หลัก)" hint="ใช้สร้าง QR ให้ลูกค้าสแกนจ่าย (พนักงานต้องตรวจสลิปเอง)"><input className="input" value={s.shop.promptPayId} onChange={(e) => upd('shop', { promptPayId: e.target.value })} /></Field>
            <Field label="ข้อความหัวใบเสร็จ"><input className="input" value={s.shop.receiptHeader} onChange={(e) => upd('shop', { receiptHeader: e.target.value })} /></Field>
            <Field label="ข้อความท้ายใบเสร็จ" className="sm:col-span-2"><input className="input" value={s.shop.receiptFooter} onChange={(e) => upd('shop', { receiptFooter: e.target.value })} /></Field>
            <div className="sm:col-span-2">
              <label className="label">โลโก้ร้าน</label>
              {s.shop.logoPath && <img src={uploadUrl(s.shop.logoPath)} alt="โลโก้" className="mb-2 h-16" />}
              <div className="flex gap-2"><input ref={logo} type="file" accept="image/png,image/jpeg,image/webp" className="input" /><AsyncButton className="btn-secondary" onClick={uploadLogo}>อัปโหลด</AsyncButton></div>
            </div>
          </div>
        )}
        {tab === 'tax' && (
          <div className="space-y-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.tax.vatRegistered} onChange={(e) => upd('tax', { vatRegistered: e.target.checked })} /> ร้านจดทะเบียนภาษีมูลค่าเพิ่ม (VAT)</label>
            <Field label="อัตรา VAT (%)"><input type="number" className="input w-32" value={s.tax.vatRate} onChange={(e) => upd('tax', { vatRate: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.tax.pricesIncludeVat} onChange={(e) => upd('tax', { pricesIncludeVat: e.target.checked })} /> ราคาขายรวม VAT แล้ว</label>
            <p className="text-sm text-slate-500">ผลต่อต้นทุน: ร้านที่จด VAT จะไม่รวมภาษีซื้อในต้นทุนสินค้า (ขอคืนได้) · ร้านที่ไม่ได้จด VAT จะรวมภาษีซื้อเป็นต้นทุน · ใบเสร็จนี้ไม่ใช่ใบกำกับภาษีเต็มรูป</p>
          </div>
        )}
        {tab === 'printing' && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="ขนาดกระดาษ"><select className="input" value={s.printing.paperWidth} onChange={(e) => upd('printing', { paperWidth: Number(e.target.value) as 58 })}><option value={58}>58 มม.</option><option value={80}>80 มม.</option></select></Field>
              <Field label="วิธีพิมพ์"><select className="input" value={s.printing.mode} onChange={(e) => upd('printing', { mode: e.target.value as 'BROWSER' })}>
                <option value="BROWSER">ผ่านเบราว์เซอร์ (ไดรเวอร์เครื่องพิมพ์ใน Windows)</option>
                <option value="NETWORK">ESC/POS ผ่าน LAN (IP เครื่องพิมพ์ พอร์ต 9100)</option>
                <option value="AGENT">ESC/POS ผ่าน Print Agent (เครื่องพิมพ์ USB)</option>
              </select></Field>
              {s.printing.mode === 'NETWORK' && <>
                <Field label="IP เครื่องพิมพ์"><input className="input" value={s.printing.networkHost} onChange={(e) => upd('printing', { networkHost: e.target.value })} placeholder="192.168.1.50" /></Field>
                <Field label="พอร์ต"><input type="number" className="input" value={s.printing.networkPort} onChange={(e) => upd('printing', { networkPort: Number(e.target.value) })} /></Field>
              </>}
              {s.printing.mode === 'AGENT' && <Field label="URL ของ Print Agent (มองจากเครื่อง Server)" className="sm:col-span-2"><input className="input" value={s.printing.agentUrl} onChange={(e) => upd('printing', { agentUrl: e.target.value })} /></Field>}
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.printing.autoPrint} onChange={(e) => upd('printing', { autoPrint: e.target.checked })} /> พิมพ์ใบเสร็จอัตโนมัติหลังขาย</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.printing.showLogo} onChange={(e) => upd('printing', { showLogo: e.target.checked })} /> แสดงโลโก้บนใบเสร็จ</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.printing.openCashDrawer} onChange={(e) => upd('printing', { openCashDrawer: e.target.checked })} /> เปิดลิ้นชักเงินอัตโนมัติ (ESC/POS เท่านั้น)</label>
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <AsyncButton className="btn-secondary" onClick={() => printLines(testLines(s), s)}>ทดสอบพิมพ์ (ใช้ค่าที่ยังไม่บันทึก)</AsyncButton>
              <AsyncButton className="btn-secondary" onClick={() => printLines(saleReceiptLines(SAMPLE, s), s)}>พิมพ์ใบเสร็จตัวอย่าง</AsyncButton>
            </div>
            <div>
              <p className="label">ตัวอย่างใบเสร็จ</p>
              <div className="inline-block rounded border bg-white p-2 shadow-inner" dangerouslySetInnerHTML={{ __html: linesToHtml(saleReceiptLines(SAMPLE, s), s.printing.paperWidth).replace(/<style>.*?<\/style>/, '') }} />
            </div>
          </div>
        )}
        {tab === 'inventory' && (
          <div className="space-y-3">
            <Field label="นโยบายสินค้าหมดอายุ"><select className="input" value={s.inventory.expiredSalePolicy} onChange={(e) => upd('inventory', { expiredSalePolicy: e.target.value as 'BLOCK' })}><option value="BLOCK">ห้ามขายสินค้าหมดอายุ (แนะนำ)</option><option value="WARN">ขายได้แต่แจ้งเตือน</option></select></Field>
            <Field label="แจ้งเตือนใกล้หมดอายุล่วงหน้า (วัน)"><input type="number" className="input w-32" value={s.inventory.nearExpiryDays} onChange={(e) => upd('inventory', { nearExpiryDays: Number(e.target.value) })} /></Field>
            <Field label="เครดิตเริ่มต้น (วัน)"><input type="number" className="input w-32" value={s.inventory.defaultCreditDays} onChange={(e) => upd('inventory', { defaultCreditDays: Number(e.target.value) })} /></Field>
          </div>
        )}
        {tab === 'backup' && (
          <div className="space-y-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.backup.enabled} onChange={(e) => upd('backup', { enabled: e.target.checked })} /> สำรองข้อมูลอัตโนมัติทุกวัน</label>
            <Field label="เวลา (เวลาไทย)"><input type="time" className="input w-32" value={s.backup.time} onChange={(e) => upd('backup', { time: e.target.value })} /></Field>
            <Field label="เก็บไฟล์สำรองไว้ (วัน)"><input type="number" className="input w-32" value={s.backup.retentionDays} onChange={(e) => upd('backup', { retentionDays: Number(e.target.value) })} /></Field>
            <Field label="คัดลอกไปเก็บเพิ่มที่ (External HDD / NAS)" hint="path บนเครื่อง Server เช่น /mnt/backup-hdd หรือ E:\\pos-backup (ใน Docker ต้อง mount โฟลเดอร์ก่อน)"><input className="input" value={s.backup.extraCopyDir} onChange={(e) => upd('backup', { extraCopyDir: e.target.value })} /></Field>
          </div>
        )}
        {tab === 'offline' && (
          <div className="space-y-3">
            <label className="flex items-center gap-2"><input type="checkbox" checked={s.offline.enabled} onChange={(e) => upd('offline', { enabled: e.target.checked })} /> อนุญาตเก็บรายการขายในเครื่องเมื่อ Server ติดต่อไม่ได้</label>
            <Field label="จำนวนรายการรอซิงก์สูงสุดต่อเครื่อง"><input type="number" className="input w-32" value={s.offline.maxPendingSales} onChange={(e) => upd('offline', { maxPendingSales: Number(e.target.value) })} /></Field>
            <p className="text-sm text-slate-500">รายการที่เก็บในเครื่องยังไม่ถือเป็นยอดขายสำเร็จ และอาจถูกปฏิเสธเมื่อซิงก์ (เช่น สต็อกไม่พอ ราคาเปลี่ยน) — ควรแก้ไขการเชื่อมต่อ Server ให้เร็วที่สุด</p>
          </div>
        )}
        <div className="border-t pt-3"><AsyncButton onClick={save}>บันทึก</AsyncButton></div>
      </div>
    </Page>
  );
}
