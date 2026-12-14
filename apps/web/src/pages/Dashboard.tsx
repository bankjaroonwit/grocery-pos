import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { MOVEMENT_TYPE_LABELS } from '@grocery-pos/shared';
import { get } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDateTime, formatQty } from '../lib/format';
import { Page } from '../components/Layout';
import { PageHeader, QueryView, StatCard } from '../components/ui';
import { BarChart } from '../components/Chart';

interface Dash {
  today: Record<string, string | number>;
  month: Record<string, string | number>;
  payments: Record<string, string | number>;
  itemsSoldToday: string;
  outstandingReceivables: string;
  lowStockCount: number;
  outOfStockCount: number;
  nearExpiryCount: number;
  expiredCount: number;
  chart: { period: string; netSales: string; grossProfit?: string }[];
  topProducts: { name: string; qty_sold: string; unit: string }[];
  recentMovements: { id: string; product: string; type: string; qtyChange: string; createdAt: string }[];
  backup?: { warning: string | null };
  formula: Record<string, string>;
}

export function DashboardPage() {
  const { can } = useApp();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => get<Dash>('/reports/dashboard'), refetchInterval: 60_000 });
  const profit = can('reports.profit');
  return (
    <Page>
      <PageHeader title="แดชบอร์ด" subtitle="ข้อมูลจริงจากฐานข้อมูล อัปเดตทุก 1 นาที" actions={can('pos.sell') && <Link to="/pos" className="btn-primary">เปิดหน้าขาย</Link>} />
      <QueryView q={q}>
        {(d) => (
          <div className="space-y-4">
            {d.backup?.warning && <div className="flex items-center gap-2 rounded-lg bg-red-50 p-3 text-red-700"><AlertTriangle size={18} /> {d.backup.warning} — <Link to="/backups" className="underline">ตรวจสอบ</Link></div>}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="ยอดขายสุทธิวันนี้" value={baht(d.today.netSales)} hint={`${d.today.bills} บิล · ${formatQty(d.itemsSoldToday)} ชิ้น`} />
              <StatCard label="ยอดขายเดือนนี้" value={baht(d.month.netSales)} hint={`${d.month.bills} บิล`} />
              {profit && <StatCard label="กำไรขั้นต้นวันนี้" value={baht(d.today.grossProfit)} tone="good" />}
              {profit && <StatCard label="กำไรสุทธิวันนี้" value={baht(d.today.netProfit)} hint={`รายจ่ายวันนี้ ${baht(d.today.expenses)}`} tone={Number(d.today.netProfit) < 0 ? 'bad' : 'good'} />}
              <StatCard label="เงินสดรับวันนี้ (สุทธิ)" value={baht(d.payments.netCashReceived)} />
              <StatCard label="เงินโอนรับวันนี้ (สุทธิ)" value={baht(d.payments.netTransferReceived)} />
              <StatCard label="ขายเชื่อวันนี้" value={baht(d.payments.salesCredit)} />
              <StatCard label="ลูกหนี้คงค้างทั้งหมด" value={baht(d.outstandingReceivables)} tone="warn" />
            </div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Link to="/inventory?tab=low"><StatCard label="สินค้าใกล้หมด" value={d.lowStockCount} tone={d.lowStockCount ? 'warn' : 'default'} /></Link>
              <Link to="/inventory?tab=low"><StatCard label="สินค้าหมดสต็อก" value={d.outOfStockCount} tone={d.outOfStockCount ? 'bad' : 'default'} /></Link>
              <Link to="/inventory?tab=expiry"><StatCard label="ใกล้หมดอายุ (ล็อต)" value={d.nearExpiryCount} tone={d.nearExpiryCount ? 'warn' : 'default'} /></Link>
              <Link to="/inventory?tab=expired"><StatCard label="หมดอายุแล้ว (ล็อต)" value={d.expiredCount} tone={d.expiredCount ? 'bad' : 'default'} /></Link>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="card p-4 lg:col-span-2">
                <h3 className="mb-2 font-semibold">ยอดขายสุทธิ 30 วันล่าสุด</h3>
                <BarChart data={d.chart.map((c) => ({ label: c.period.slice(5), value: Number(c.netSales), value2: profit ? Number(c.grossProfit) : undefined }))} legend={profit ? ['ยอดขายสุทธิ', 'กำไรขั้นต้น'] : ['ยอดขายสุทธิ']} />
              </div>
              <div className="card p-4">
                <h3 className="mb-2 font-semibold">สินค้าขายดี 30 วัน</h3>
                <ol className="space-y-1 text-sm">
                  {d.topProducts.filter((t) => Number(t.qty_sold) > 0).map((t, i) => <li key={i} className="flex justify-between"><span>{i + 1}. {t.name}</span><span className="tabular-nums">{formatQty(t.qty_sold)} {t.unit}</span></li>)}
                  {!d.topProducts.some((t) => Number(t.qty_sold) > 0) && <li className="text-slate-400">ยังไม่มียอดขาย</li>}
                </ol>
              </div>
            </div>
            <div className="card p-4">
              <h3 className="mb-2 font-semibold">ความเคลื่อนไหวสต็อกล่าสุด</h3>
              <table className="table-base"><tbody className="divide-y">
                {d.recentMovements.map((m) => <tr key={m.id}><td>{fmtDateTime(m.createdAt)}</td><td>{m.product}</td><td>{MOVEMENT_TYPE_LABELS[m.type] ?? m.type}</td><td className={`num ${Number(m.qtyChange) < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{Number(m.qtyChange) > 0 ? '+' : ''}{formatQty(m.qtyChange)}</td></tr>)}
                {!d.recentMovements.length && <tr><td className="text-slate-400">ยังไม่มีข้อมูล</td></tr>}
              </tbody></table>
            </div>
            {profit && <p className="text-xs text-slate-500">{d.formula.netSales} · {d.formula.grossProfit} · {d.formula.netProfit} · {d.formula.note}</p>}
          </div>
        )}
      </QueryView>
    </Page>
  );
}
