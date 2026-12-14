import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import { downloadUrl, get, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, daysAgo, formatQty, todayStr } from '../lib/format';
import { Page } from '../components/Layout';
import { DateRange, PageHeader, QueryView, StatCard, Tabs } from '../components/ui';

type Tab = 'profit' | 'product' | 'category' | 'cashier' | 'payments' | 'inventory' | 'movers' | 'slow' | 'receivables' | 'expenses' | 'payables' | 'sessions';
type Row = Record<string, string | number | null>;
type Col = [key: string, label: string, numeric?: boolean];

const ENDPOINTS: Record<Tab, { url: string; params?: Record<string, string>; cols: Col[]; dated: boolean }> = {
  profit: { url: '/reports/profit', dated: true, cols: [['period', 'ช่วงเวลา'], ['bills', 'บิล', true], ['grossSales', 'ยอดขายตามบิล', true], ['discounts', 'ส่วนลด', true], ['returns', 'รับคืน', true], ['netSales', 'ยอดขายสุทธิ', true], ['cogs', 'ต้นทุนขาย', true], ['grossProfit', 'กำไรขั้นต้น', true], ['grossMarginPct', '% กำไร', true], ['expenses', 'ค่าใช้จ่าย', true], ['netProfit', 'กำไรสุทธิ', true]] },
  product: { url: '/reports/sales-by-product', dated: true, cols: [['sku', 'SKU'], ['name', 'สินค้า'], ['category', 'หมวด'], ['qty', 'จำนวน', true], ['unit', 'หน่วย'], ['revenue', 'ยอดขายสุทธิ', true], ['cost', 'ต้นทุน', true], ['profit', 'กำไร', true]] },
  category: { url: '/reports/sales-by-category', dated: true, cols: [['category', 'หมวดหมู่'], ['revenue', 'ยอดขายสุทธิ', true], ['cost', 'ต้นทุน', true], ['profit', 'กำไร', true]] },
  cashier: { url: '/reports/sales-by-cashier', dated: true, cols: [['cashier', 'พนักงาน'], ['bills', 'บิล', true], ['total', 'ยอดขาย', true]] },
  payments: { url: '/reports/payments', dated: true, cols: [] },
  inventory: { url: '/reports/inventory', dated: false, cols: [['sku', 'SKU'], ['name', 'สินค้า'], ['category', 'หมวด'], ['qty', 'คงเหลือ', true], ['unit', 'หน่วย'], ['average_cost', 'ต้นทุนเฉลี่ย', true], ['value', 'มูลค่าตามทุน', true]] },
  movers: { url: '/reports/movers', params: { kind: 'fast' }, dated: true, cols: [['sku', 'SKU'], ['name', 'สินค้า'], ['qty_sold', 'ขายได้', true], ['on_hand', 'คงเหลือ', true], ['unit', 'หน่วย']] },
  slow: { url: '/reports/movers', params: { kind: 'slow' }, dated: true, cols: [['sku', 'SKU'], ['name', 'สินค้า'], ['qty_sold', 'ขายได้', true], ['on_hand', 'คงเหลือ', true], ['unit', 'หน่วย']] },
  receivables: { url: '/reports/receivables', dated: false, cols: [['customer', 'ลูกค้า'], ['phone', 'โทร'], ['sale_no', 'บิล'], ['due_date', 'ครบกำหนด'], ['original_amount', 'ยอดเดิม', true], ['balance', 'คงค้าง', true], ['days_overdue', 'เกินกำหนด (วัน)', true]] },
  expenses: { url: '/reports/expenses', dated: true, cols: [['category', 'หมวด'], ['count', 'จำนวนรายการ', true], ['amount', 'รวม', true]] },
  payables: { url: '/reports/payables', dated: false, cols: [['supplier', 'ผู้จำหน่าย'], ['invoice_no', 'เลขใบกำกับ'], ['gr_no', 'ใบรับ'], ['due_date', 'ครบกำหนด'], ['total', 'ยอดรวม', true], ['paid', 'จ่ายแล้ว', true], ['balance', 'คงค้าง', true]] },
  sessions: { url: '/reports/cash-sessions', dated: true, cols: [['sessionNo', 'กะ'], ['status', 'สถานะ'], ['openedAt', 'เปิด'], ['closedAt', 'ปิด'], ['openingFloat', 'ตั้งต้น', true], ['expectedCash', 'ควรมี', true], ['countedCash', 'นับได้', true], ['difference', 'ส่วนต่าง', true]] },
};
const COUNT_KEYS = ['qty', 'qty_sold', 'on_hand', 'bills', 'count', 'days_overdue', 'grossMarginPct'];

export function ReportsPage() {
  const { can } = useApp();
  const [tab, setTab] = useState<Tab>(can('reports.profit') ? 'profit' : can('reports.sales') ? 'product' : can('reports.finance') ? 'payments' : 'inventory');
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(todayStr());
  const [period, setPeriod] = useState('day');
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const ep = ENDPOINTS[tab];
  const params: Record<string, string> = { ...(ep.dated ? { from, to } : {}), ...ep.params, ...(tab === 'profit' ? { period } : {}) };
  const q = useQuery({ queryKey: ['report', tab, params], queryFn: () => get<unknown>(`${ep.url}${qs(params)}`) });
  const rowsOf = (d: unknown): Row[] => (tab === 'profit' ? (d as { rows: Row[] }).rows : tab === 'expenses' ? (d as { byCategory: Row[] }).byCategory : (d as Row[]));
  const canExport = !['payments', 'category'].includes(tab);

  return (
    <Page>
      <PageHeader title="รายงาน" actions={<>
        {canExport && <button className="btn-secondary" onClick={() => downloadUrl(`${ep.url}${qs({ ...params, format: 'xlsx' })}`)}><Download size={16} /> Excel</button>}
        {canExport && <button className="btn-secondary" onClick={() => downloadUrl(`${ep.url}${qs({ ...params, format: 'csv' })}`)}><Download size={16} /> CSV</button>}
        <button className="btn-secondary" onClick={() => window.print()}><Printer size={16} /> พิมพ์</button>
      </>} />
      <Tabs value={tab} onChange={(t) => { setTab(t); setSort(null); }} tabs={[
        { value: 'profit', label: 'กำไร', hidden: !can('reports.profit') },
        { value: 'product', label: 'ยอดขายตามสินค้า', hidden: !can('reports.sales') },
        { value: 'category', label: 'ตามหมวดหมู่', hidden: !can('reports.sales') },
        { value: 'cashier', label: 'ตามพนักงาน', hidden: !can('reports.sales') },
        { value: 'payments', label: 'ช่องทางชำระเงิน', hidden: !can('reports.finance') },
        { value: 'inventory', label: 'สินค้าคงเหลือ', hidden: !can('reports.inventory') },
        { value: 'movers', label: 'ขายดี', hidden: !can('reports.inventory') },
        { value: 'slow', label: 'ขายช้า', hidden: !can('reports.inventory') },
        { value: 'receivables', label: 'ลูกหนี้', hidden: !can('reports.finance') },
        { value: 'expenses', label: 'ค่าใช้จ่าย', hidden: !can('reports.finance') },
        { value: 'payables', label: 'เจ้าหนี้', hidden: !can('reports.finance') },
        { value: 'sessions', label: 'เปิด-ปิดกะ', hidden: !can('reports.finance') },
      ]} />
      <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
        {ep.dated && <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />}
        {tab === 'profit' && <select className="input w-32" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="day">รายวัน</option><option value="month">รายเดือน</option><option value="year">รายปี</option></select>}
        {tab !== 'payments' && <input className="input w-56" placeholder="ค้นหาในรายงาน" value={search} onChange={(e) => setSearch(e.target.value)} />}
      </div>
      <QueryView q={q}>{(d) => {
        if (tab === 'payments') {
          const p = d as Record<string, string>;
          return (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              <StatCard label="ขาย: เงินสด" value={baht(p.salesCash)} /><StatCard label="ขาย: เงินโอน" value={baht(p.salesTransfer)} /><StatCard label="ขาย: เชื่อ" value={baht(p.salesCredit)} hint={`${p.creditBills} บิล`} />
              <StatCard label="รับชำระหนี้: เงินสด" value={baht(p.debtCollectedCash)} /><StatCard label="รับชำระหนี้: โอน" value={baht(p.debtCollectedTransfer)} /><StatCard label="คืนเงิน (สด/โอน)" value={`${baht(p.refundCash)} / ${baht(p.refundTransfer)}`} tone="bad" />
              <StatCard label="เงินสดรับสุทธิ" value={baht(p.netCashReceived)} tone="good" /><StatCard label="เงินโอนรับสุทธิ" value={baht(p.netTransferReceived)} tone="good" />
              <p className="col-span-full text-xs text-slate-500">การรับชำระหนี้เป็นเงินที่ได้รับจากยอดขายเชื่อเดิม ไม่นับเป็นยอดขายใหม่</p>
            </div>
          );
        }
        let rows = rowsOf(d).filter((r) => !search || Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(search.toLowerCase())));
        if (sort) {
          rows = [...rows].sort((a, b) => {
            const x = a[sort.key], y = b[sort.key];
            const n = Number(x) - Number(y);
            const c = Number.isNaN(n) ? String(x ?? '').localeCompare(String(y ?? ''), 'th') : n;
            return sort.desc ? -c : c;
          });
        }
        const cols = ep.cols.filter(([k]) => rows.length === 0 || k in rows[0]);
        const totals = tab === 'profit' ? (d as { totals: Row; formula: Record<string, string> }) : null;
        return (
          <div className="card overflow-x-auto">
            <table className="table-base">
              <thead><tr>{cols.map(([k, label, num]) => <th key={k} className={`cursor-pointer ${num ? 'num' : ''}`} onClick={() => setSort({ key: k, desc: sort?.key === k ? !sort.desc : true })}>{label}{sort?.key === k ? (sort.desc ? ' ▼' : ' ▲') : ''}</th>)}</tr></thead>
              <tbody className="divide-y">
                {rows.map((r, i) => <tr key={i}>{cols.map(([k, , num]) => <td key={k} className={num ? 'num' : ''}>{num ? (COUNT_KEYS.includes(k) ? formatQty(r[k] ?? 0) : baht(r[k] ?? 0)) : String(r[k] ?? '-')}</td>)}</tr>)}
                {rows.length === 0 && <tr><td colSpan={cols.length} className="py-8 text-center text-slate-400">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>}
              </tbody>
              {totals && <tfoot className="bg-slate-50 font-bold"><tr>{cols.map(([k, , num]) => <td key={k} className={num ? 'num' : ''}>{k === 'period' ? 'รวม' : k === 'grossMarginPct' ? '' : num ? (k === 'bills' ? totals.totals[k] : baht(totals.totals[k])) : ''}</td>)}</tr></tfoot>}
            </table>
            {totals && <ul className="space-y-0.5 p-3 text-xs text-slate-500">{Object.values(totals.formula).map((f) => <li key={f}>• {f}</li>)}</ul>}
          </div>
        );
      }}</QueryView>
    </Page>
  );
}
