import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { get } from '../lib/api';
import { useApp } from '../lib/context';
import { listQueue, updateQueued, type QueuedSale } from '../lib/offline';
import { baht, fmtDateTime } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, PageHeader, QueryView, useConfirm } from '../components/ui';

const COLOR: Record<string, 'amber' | 'red' | 'green' | 'blue' | 'slate'> = { PENDING: 'amber', SYNCING: 'blue', CONFLICT: 'red', SYNCED: 'green', CANCELLED: 'slate' };
const LABEL: Record<string, string> = { PENDING: 'รอส่ง', SYNCING: 'กำลังส่ง', CONFLICT: 'ข้อมูลขัดแย้ง', SYNCED: 'บันทึกสำเร็จ', CANCELLED: 'ยกเลิก' };

export function SyncPage() {
  const { online, triggerSync } = useApp();
  const confirm = useConfirm();
  const [items, setItems] = useState<QueuedSale[]>([]);
  useEffect(() => {
    const reload = () => listQueue().then(setItems);
    reload();
    window.addEventListener('queue:changed', reload);
    return () => window.removeEventListener('queue:changed', reload);
  }, []);
  const history = useQuery({
    queryKey: ['sync-history'],
    queryFn: () => get<{ id: string; status: string; deviceId: string | null; error: string | null; receivedAt: string }[]>('/sync/history?pageSize=100'),
    enabled: online,
  });

  const retryWithCurrentPrice = async (q: QueuedSale) => {
    const c = await confirm({ title: 'ส่งใหม่ด้วยราคาปัจจุบัน', message: 'ระบบจะคิดราคาตามราคาปัจจุบันใน Server (ยอดอาจต่างจากที่เก็บเงินลูกค้าไว้) ตรวจสอบกับลูกค้าก่อน', confirmText: 'ส่งใหม่' });
    if (!c.ok) return;
    const payload = { ...q.payload };
    delete payload.expectedTotal;
    await updateQueued(q.idempotencyKey, { payload, status: 'PENDING', lastError: null });
    await triggerSync();
  };
  const cancel = async (q: QueuedSale) => {
    const c = await confirm({ title: 'ยกเลิกรายการนี้', message: 'รายการนี้จะไม่ถูกบันทึกเป็นยอดขาย หากรับเงินลูกค้าไว้แล้วต้องคืนเงินหรือทำรายการขายใหม่', danger: true });
    if (c.ok) await updateQueued(q.idempotencyKey, { status: 'CANCELLED' });
  };

  return (
    <Page>
      <PageHeader
        title="รายการรอซิงก์ (Offline Queue)"
        subtitle="รายการที่บันทึกในเครื่องตอน Server ติดต่อไม่ได้ — ยังไม่ใช่การขายสำเร็จจนกว่าสถานะเป็น “บันทึกสำเร็จ”"
        actions={<AsyncButton onClick={triggerSync} disabled={!online}><RefreshCw size={16} /> ส่งตอนนี้</AsyncButton>}
      />
      {!online && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">ยังติดต่อ Server ไม่ได้ ระบบจะส่งอัตโนมัติเมื่อเชื่อมต่อได้</div>}
      <div className="card mb-6 overflow-x-auto">
        {items.length === 0 ? (
          <p className="p-6 text-center text-slate-400">ไม่มีรายการในเครื่องนี้</p>
        ) : (
          <table className="table-base">
            <thead><tr><th>เวลาในเครื่อง</th><th className="num">ยอด</th><th>ลูกค้า</th><th>สถานะ</th><th>รายละเอียด</th><th /></tr></thead>
            <tbody className="divide-y">
              {items.map((q) => (
                <tr key={q.idempotencyKey}>
                  <td>{fmtDateTime(q.createdAt)}</td><td className="num">{baht(q.summary.total)}</td><td>{q.summary.customerName ?? '-'}</td>
                  <td><Badge color={COLOR[q.status]}>{LABEL[q.status]}</Badge></td>
                  <td className="text-xs">{q.saleNo ? `เลขที่บิล ${q.saleNo}` : q.lastError}{q.attempts > 0 && <div className="text-slate-400">ส่งแล้ว {q.attempts} ครั้ง</div>}</td>
                  <td className="whitespace-nowrap">
                    {q.status === 'CONFLICT' && (
                      <>
                        {q.errorCode === 'PRICE_CHANGED' && <AsyncButton className="btn-secondary btn-sm" onClick={() => retryWithCurrentPrice(q)}>ใช้ราคาปัจจุบัน</AsyncButton>}
                        <AsyncButton className="btn-secondary btn-sm" onClick={async () => { await updateQueued(q.idempotencyKey, { status: 'PENDING' }); await triggerSync(); }}>ลองใหม่</AsyncButton>
                        <AsyncButton className="btn-ghost btn-sm text-red-600" onClick={() => cancel(q)}>ยกเลิก</AsyncButton>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <h2 className="mb-2 font-semibold">ประวัติการรับรายการที่ Server</h2>
      <div className="card overflow-x-auto">
        <QueryView q={history} empty={(d) => !d.length}>
          {(d) => (
            <table className="table-base">
              <thead><tr><th>เวลา</th><th>อุปกรณ์</th><th>สถานะ</th><th>ข้อผิดพลาด</th></tr></thead>
              <tbody className="divide-y">{d.map((h) => <tr key={h.id}><td>{fmtDateTime(h.receivedAt)}</td><td>{h.deviceId}</td><td>{h.status}</td><td className="text-xs">{h.error}</td></tr>)}</tbody>
            </table>
          )}
        </QueryView>
      </div>
    </Page>
  );
}
