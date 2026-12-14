import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Camera, CheckCircle2, CloudOff, Minus, Plus, Printer, Search, Trash2, User, X } from 'lucide-react';
import { dec, money, PricingError, quoteCart, type Quote } from '@grocery-pos/shared';
import { useCatalog } from '../lib/catalog';
import { useApp } from '../lib/context';
import { ApiError, get, NetworkError, post, qs } from '../lib/api';
import { deviceId, enqueueSale, pendingCount } from '../lib/offline';
import { baht, formatBaht, formatQty, todayStr } from '../lib/format';
import { printLines, promptPayQrDataUrl, saleReceiptLines, type ReceiptSale } from '../lib/receipt';
import { AsyncButton, Modal, Spinner, useToast } from '../components/ui';
import { CameraScanner } from '../components/CameraScanner';

interface CartLine { key: string; productUnitId: string; qty: string; overrideUnitPrice?: string | null; manualDiscount?: string | null }
interface CustomerLite { id: string; name: string; phone: string | null; type: 'RETAIL' | 'WHOLESALE'; creditLimit: string; outstanding?: string }

const newKey = () => `sale-${crypto.randomUUID()}`;

export function PosPage() {
  const { can, settings, online, refreshPending } = useApp();
  const toast = useToast();
  const { catalog, stale, findByCode, search, units, refresh } = useCatalog();
  const [cart, setCart] = useState<CartLine[]>([]);
  const [term, setTerm] = useState('');
  const [customer, setCustomer] = useState<CustomerLite | null>(null);
  const [tier, setTier] = useState<'RETAIL' | 'WHOLESALE'>('RETAIL');
  const [billDiscount, setBillDiscount] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [custOpen, setCustOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [done, setDone] = useState<null | { sale?: ReceiptSale & { id: string }; queued?: boolean; warnings?: string[] }>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const session = useQuery({ queryKey: ['cash-current'], queryFn: () => get<{ id: string; sessionNo: string } | null>('/cash/current'), refetchInterval: 30000, retry: false });

  const addCode = useCallback(
    (code: string) => {
      const hit = findByCode(code);
      if (!hit) {
        toast.error(`ไม่พบสินค้ารหัส ${code}`);
        return false;
      }
      addUnit(hit.unit.id);
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [findByCode],
  );

  const addUnit = (productUnitId: string, qty = '1') => {
    setCart((c) => {
      const i = c.findIndex((l) => l.productUnitId === productUnitId && !l.overrideUnitPrice && !l.manualDiscount);
      if (i >= 0) {
        const copy = [...c];
        copy[i] = { ...copy[i], qty: dec(copy[i].qty).plus(dec(qty)).toString() };
        return copy;
      }
      return [...c, { key: crypto.randomUUID(), productUnitId, qty }];
    });
    setTerm('');
  };

  // ── quote คำนวณที่เครื่อง (engine เดียวกับ server) ──
  const quote = useMemo<{ q: Quote | null; error: string | null }>(() => {
    if (!cart.length) return { q: null, error: null };
    try {
      return { q: quoteCart({ lines: cart, tier, billDiscount: billDiscount || '0' }, units, catalog?.promotions ?? []), error: null };
    } catch (e) {
      return { q: null, error: e instanceof PricingError ? e.message : String(e) };
    }
  }, [cart, tier, billDiscount, units, catalog]);

  // ── คีย์ลัด ──
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (payOpen || custOpen || done) return;
      if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === 'F8') { e.preventDefault(); setCustOpen(true); }
      if (e.key === 'F9' || e.key === 'F12') { e.preventDefault(); if (quote.q) setPayOpen(true); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [payOpen, custOpen, done, quote.q]);

  const results = useMemo(() => search(term, 12), [search, term]);

  const onSearchEnter = () => {
    const t = term.trim();
    if (!t) { if (quote.q) setPayOpen(true); return; }
    if (findByCode(t)) { addCode(t); return; }
    if (results.length === 1) { const p = results[0]; addUnit((p.units.find((u) => u.isBase) ?? p.units[0]).id); return; }
    if (results.length === 0) toast.error(`ไม่พบสินค้า "${t}"`);
  };

  const updateLine = (key: string, patch: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key: string) => setCart((c) => c.filter((l) => l.key !== key));
  const clear = () => { setCart([]); setBillDiscount(''); setCustomer(null); setTier('RETAIL'); setTerm(''); searchRef.current?.focus(); };

  const chooseCustomer = (c: CustomerLite | null) => {
    setCustomer(c);
    setTier(c?.type ?? 'RETAIL');
    setCustOpen(false);
  };

  const finish = async (sale?: ReceiptSale & { id: string }, queued?: boolean, warnings?: string[]) => {
    setPayOpen(false);
    setDone({ sale, queued, warnings });
    clear();
    if (sale && settings?.printing.autoPrint) {
      try {
        await printLines(saleReceiptLines(sale, settings), settings);
        await post(`/sales/${sale.id}/printed`).catch(() => {});
      } catch (e) {
        toast.error(e);
      }
    }
    refresh();
    session.refetch();
  };

  const noSession = online && session.data === null;

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* ซ้าย: ค้นหา + ตะกร้า */}
      <section className="flex min-h-0 flex-1 flex-col border-r bg-white">
        <div className="space-y-2 border-b p-3">
          {!online && (
            <div className="flex items-center gap-2 rounded-lg bg-red-50 p-2 text-sm text-red-700"><CloudOff size={16} /> ติดต่อ Server ไม่ได้ — การขายจะถูกเก็บไว้ในเครื่องเป็น "รอบันทึก" และยังไม่ถือว่าขายสำเร็จ</div>
          )}
          {stale && online && <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">กำลังใช้ข้อมูลสินค้าที่เก็บไว้ในเครื่อง</div>}
          {noSession && (
            <div className="flex items-center justify-between rounded-lg bg-amber-50 p-2 text-sm text-amber-800">
              <span><AlertTriangle size={16} className="mr-1 inline" />ยังไม่ได้เปิดกะเงินสด — ต้องเปิดกะก่อนขาย</span>
              {can('cash.operate') && <Link to="/cash" className="btn-primary btn-sm">เปิดกะ</Link>}
            </div>
          )}
          <div className="relative flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={20} />
              <input
                ref={searchRef}
                autoFocus
                className="input h-12 pl-10 text-lg"
                placeholder="สแกนบาร์โค้ด / พิมพ์ชื่อหรือ SKU แล้วกด Enter  (F2)"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onSearchEnter(); } if (e.key === 'Escape') setTerm(''); }}
                aria-label="ค้นหาสินค้า"
              />
              {term && results.length > 0 && (
                <ul className="absolute z-20 mt-1 max-h-96 w-full overflow-y-auto rounded-lg border bg-white shadow-lg">
                  {results.map((p) => (
                    <li key={p.id} className="border-b last:border-0">
                      <div className="flex items-center justify-between px-3 py-2">
                        <div>
                          <div className="font-medium">{p.name}</div>
                          <div className="text-xs text-slate-500">{p.sku} · คงเหลือ {formatQty(p.balance?.qtyOnHand ?? 0)}</div>
                        </div>
                        <div className="flex flex-wrap justify-end gap-1">
                          {p.units.map((u) => {
                            const price = u.prices.find((x) => x.tier === 'RETAIL' && Number(x.minQty) === 1)?.price;
                            return <button key={u.id} className="btn-secondary btn-sm" onClick={() => addUnit(u.id)}>{u.unit.name} {price ? baht(price) : ''}</button>;
                          })}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <button className="btn-secondary h-12" onClick={() => setCamOpen(true)} title="สแกนด้วยกล้อง" aria-label="สแกนด้วยกล้อง"><Camera size={20} /></button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!catalog ? (
            <div className="flex items-center justify-center gap-2 p-10 text-slate-500"><Spinner /> กำลังโหลดสินค้า...</div>
          ) : cart.length === 0 ? (
            <div className="p-10 text-center text-slate-400">สแกนสินค้าหรือค้นหาเพื่อเริ่มขาย</div>
          ) : (
            <table className="table-base">
              <thead><tr><th>สินค้า</th><th className="w-40">จำนวน</th><th className="num">ราคา</th><th className="num">รวม</th><th /></tr></thead>
              <tbody className="divide-y">
                {cart.map((l, i) => {
                  const u = units.get(l.productUnitId);
                  const ql = quote.q?.lines[i];
                  const stock = dec(u?.product.balance?.qtyOnHand ?? 0);
                  const need = dec(l.qty || 0).times(dec(u?.factor ?? 1));
                  const short = need.gt(stock);
                  return (
                    <tr key={l.key} className={short ? 'bg-red-50' : ''}>
                      <td>
                        <div className="font-medium">{u?.product.name ?? 'ไม่พบสินค้า'}</div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <select className="rounded border px-1 py-0.5" value={l.productUnitId} onChange={(e) => updateLine(l.key, { productUnitId: e.target.value })} aria-label="หน่วย">
                            {u?.product.units.map((x) => <option key={x.id} value={x.id}>{x.unit.name}{Number(x.factor) !== 1 ? ` (${formatQty(x.factor)})` : ''}</option>)}
                          </select>
                          {ql?.promotionName && <span className="badge bg-pink-100 text-pink-700">{ql.promotionName}</span>}
                          {short && <span className="font-semibold text-red-600">สต็อกไม่พอ (มี {formatQty(stock)})</span>}
                        </div>
                        {(can('pos.price_override') || can('pos.discount')) && (
                          <details className="mt-1 text-xs">
                            <summary className="cursor-pointer text-slate-500">ปรับราคา/ส่วนลด</summary>
                            <div className="mt-1 flex gap-2">
                              {can('pos.price_override') && <input className="input w-28 py-1" placeholder="ราคาใหม่" inputMode="decimal" value={l.overrideUnitPrice ?? ''} onChange={(e) => updateLine(l.key, { overrideUnitPrice: e.target.value || null })} />}
                              {can('pos.discount') && <input className="input w-28 py-1" placeholder="ส่วนลด ฿" inputMode="decimal" value={l.manualDiscount ?? ''} onChange={(e) => updateLine(l.key, { manualDiscount: e.target.value || null })} />}
                            </div>
                          </details>
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <button className="btn-secondary btn-sm h-9 w-9" aria-label="ลด" onClick={() => dec(l.qty).gt(1) ? updateLine(l.key, { qty: dec(l.qty).minus(1).toString() }) : removeLine(l.key)}><Minus size={14} /></button>
                          <input className="input w-16 py-1 text-center" inputMode="decimal" value={l.qty} onChange={(e) => updateLine(l.key, { qty: e.target.value.replace(/[^\d.]/g, '') })} aria-label="จำนวน" />
                          <button className="btn-secondary btn-sm h-9 w-9" aria-label="เพิ่ม" onClick={() => updateLine(l.key, { qty: dec(l.qty || 0).plus(1).toString() })}><Plus size={14} /></button>
                        </div>
                      </td>
                      <td className="num">{ql ? formatBaht(ql.unitPrice) : '-'}{ql && Number(ql.lineDiscount) > 0 && <div className="text-xs text-pink-600">-{formatBaht(ql.lineDiscount)}</div>}</td>
                      <td className="num font-semibold">{ql ? formatBaht(ql.lineTotal) : '-'}</td>
                      <td><button className="btn-ghost btn-sm text-red-600" onClick={() => removeLine(l.key)} aria-label="ลบ"><Trash2 size={16} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* ขวา: สรุปยอด */}
      <aside className="flex w-full shrink-0 flex-col gap-3 bg-slate-50 p-3 lg:w-96">
        <button className="card flex items-center justify-between p-3 text-left" onClick={() => setCustOpen(true)}>
          <div className="flex items-center gap-2"><User size={18} /><div><div className="font-medium">{customer?.name ?? 'ลูกค้าทั่วไป'}</div><div className="text-xs text-slate-500">{customer?.phone ?? 'กด F8 เพื่อเลือกลูกค้า'}</div></div></div>
          {customer && <span className="text-xs text-slate-400" onClick={(e) => { e.stopPropagation(); chooseCustomer(null); }}><X size={16} /></span>}
        </button>
        <div className="card flex p-1">
          {(['RETAIL', 'WHOLESALE'] as const).map((t) => (
            <button key={t} className={`flex-1 rounded-lg py-2 text-sm font-medium ${tier === t ? 'bg-brand-600 text-white' : 'text-slate-600'}`} onClick={() => setTier(t)}>{t === 'RETAIL' ? 'ราคาปลีก' : 'ราคาส่ง'}</button>
          ))}
        </div>
        <div className="card space-y-2 p-4 text-sm">
          <div className="flex justify-between"><span>จำนวนรายการ</span><span>{cart.length}</span></div>
          <div className="flex justify-between"><span>รวม</span><span className="tabular-nums">{formatBaht(quote.q?.subtotal ?? 0)}</span></div>
          <div className="flex justify-between text-pink-600"><span>ส่วนลดรายการ</span><span className="tabular-nums">-{formatBaht(quote.q?.lineDiscountTotal ?? 0)}</span></div>
          {can('pos.discount') && (
            <div className="flex items-center justify-between gap-2"><span>ส่วนลดท้ายบิล</span><input className="input w-28 py-1 text-right" inputMode="decimal" value={billDiscount} onChange={(e) => setBillDiscount(e.target.value.replace(/[^\d.]/g, ''))} placeholder="0.00" /></div>
          )}
          {quote.error && <div className="rounded bg-red-50 p-2 text-red-700">{quote.error}</div>}
        </div>
        <div className="card p-4 text-center">
          <div className="text-sm text-slate-500">ยอดชำระ</div>
          <div className="text-5xl font-bold tabular-nums text-brand-700" data-testid="pos-total">{formatBaht(quote.q?.total ?? 0)}</div>
        </div>
        <button className="btn-primary btn-lg h-16 text-xl" disabled={!quote.q || !!quote.error || (noSession && online)} onClick={() => setPayOpen(true)}>ชำระเงิน (F9)</button>
        <button className="btn-secondary" disabled={!cart.length} onClick={clear}>ล้างตะกร้า</button>
        <p className="text-center text-xs text-slate-400">F2 ค้นหา · F8 ลูกค้า · F9 ชำระเงิน · Enter (ช่องว่าง) ชำระเงิน</p>
      </aside>

      {payOpen && quote.q && (
        <PaymentModal
          quote={quote.q}
          cart={cart}
          tier={tier}
          billDiscount={billDiscount}
          customer={customer}
          onClose={() => { setPayOpen(false); searchRef.current?.focus(); }}
          onDone={finish}
          refreshPending={refreshPending}
        />
      )}
      {custOpen && <CustomerPicker onClose={() => setCustOpen(false)} onPick={chooseCustomer} />}
      <Modal open={camOpen} onClose={() => setCamOpen(false)} title="สแกนบาร์โค้ดด้วยกล้อง">
        {camOpen && <CameraScanner onDetected={(c) => { if (addCode(c)) toast.success('เพิ่มสินค้าแล้ว'); }} />}
        <p className="mt-2 text-xs text-slate-500">สแกนต่อเนื่องได้ ปิดหน้าต่างเมื่อเสร็จ</p>
      </Modal>
      {done && <DoneModal done={done} onClose={() => { setDone(null); searchRef.current?.focus(); }} />}
    </div>
  );
}

function PaymentModal({ quote, cart, tier, billDiscount, customer, onClose, onDone, refreshPending }: {
  quote: Quote; cart: CartLine[]; tier: 'RETAIL' | 'WHOLESALE'; billDiscount: string; customer: CustomerLite | null;
  onClose: () => void; onDone: (sale?: ReceiptSale & { id: string }, queued?: boolean, warnings?: string[]) => void; refreshPending: () => Promise<void>;
}) {
  const { settings } = useApp();
  const toast = useToast();
  const total = dec(quote.total);
  const [cash, setCash] = useState('');
  const [transfer, setTransfer] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [verified, setVerified] = useState(false);
  const [credit, setCredit] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // idempotency key ของบิลนี้: ถ้ากดซ้ำ/ส่งซ้ำจะได้บิลเดิม
  const key = useRef(newKey());

  const transferAmt = money(transfer || 0);
  const cashAmt = money(cash || 0);
  const remainingAfterTransfer = total.minus(transferAmt);
  const cashApplied = cashAmt.gt(remainingAfterTransfer) ? remainingAfterTransfer : cashAmt;
  const change = cashAmt.minus(cashApplied);
  const due = total.minus(transferAmt).minus(cashApplied);
  const ok = transferAmt.lte(total) && (transferAmt.isZero() || verified) && (due.lte(0) || (credit && !!customer));

  useEffect(() => {
    if (transferAmt.gt(0) && settings?.shop.promptPayId) promptPayQrDataUrl(settings.shop.promptPayId, transferAmt.toFixed(2)).then(setQr).catch(() => setQr(null));
    else setQr(null);
  }, [transfer, settings?.shop.promptPayId]); // eslint-disable-line react-hooks/exhaustive-deps

  const inflight = useRef(false); // กันกดซ้ำในจังหวะเดียวกันก่อน state อัปเดต
  const submit = async () => {
    if (inflight.current || busy || !ok) return;
    inflight.current = true;
    setBusy(true);
    setError('');
    const payload = {
      idempotencyKey: key.current,
      customerId: customer?.id ?? null,
      priceTier: tier,
      lines: cart.map((l) => ({ productUnitId: l.productUnitId, qty: l.qty, overrideUnitPrice: l.overrideUnitPrice || null, manualDiscount: l.manualDiscount || null })),
      billDiscount: billDiscount || '0',
      cashTendered: cashAmt.toFixed(2),
      transfers: transferAmt.gt(0) ? [{ amount: transferAmt.toFixed(2), reference: transferRef || null, verified: true }] : [],
      allowCredit: credit,
      creditDueDate: credit && dueDate ? dueDate : undefined,
      expectedTotal: quote.total,
      clientCreatedAt: new Date().toISOString(),
      deviceId: deviceId(),
    };
    try {
      const r = await post<{ sale: ReceiptSale & { id: string }; warnings: string[] }>('/sales', payload);
      onDone(r.sale, false, r.warnings);
    } catch (e) {
      if (e instanceof NetworkError && settings?.offline.enabled !== false) {
        if ((await pendingCount()) >= (settings?.offline.maxPendingSales ?? 200)) {
          setError('รายการรอซิงก์เต็มแล้ว ไม่สามารถเก็บรายการเพิ่มได้ กรุณาแก้ไขการเชื่อมต่อ Server');
        } else {
          await enqueueSale({ idempotencyKey: key.current, payload, summary: { total: quote.total, itemCount: cart.length, customerName: customer?.name }, status: 'PENDING', createdAt: new Date().toISOString(), attempts: 0 });
          await refreshPending();
          onDone(undefined, true);
        }
      } else if (e instanceof ApiError && e.code === 'PRICE_CHANGED') {
        setError(`${e.message} — ระบบได้โหลดราคาล่าสุดแล้ว กรุณาปิดหน้าต่างนี้และตรวจสอบยอดอีกครั้ง`);
        window.dispatchEvent(new Event('server:back'));
      } else {
        setError(e instanceof Error ? e.message : String(e));
        if (e instanceof ApiError && e.status >= 400 && e.status < 500) key.current = newKey(); // ไม่ได้บันทึก → บิลใหม่ใช้ key ใหม่ได้
      }
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  const quick = [total.toNumber(), 100, 500, 1000].filter((v, i, a) => a.indexOf(v) === i && v >= total.toNumber());

  return (
    <Modal open onClose={onClose} title={`ชำระเงิน ${baht(quote.total)}`} size="lg"
      footer={<>
        <button className="btn-secondary" onClick={onClose} disabled={busy}>ยกเลิก</button>
        <button className="btn-primary btn-lg" disabled={!ok || busy} onClick={submit} data-testid="confirm-payment">{busy && <Spinner size={16} />}ยืนยันการขาย</button>
      </>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <div>
            <label className="label">รับเงินสด</label>
            <input className="input h-14 text-2xl tabular-nums" inputMode="decimal" autoFocus value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="0.00" data-testid="cash-input" />
            <div className="mt-2 flex flex-wrap gap-2">
              {quick.map((v) => <button key={v} className="btn-secondary btn-sm" onClick={() => setCash(String(v))}>{v === total.toNumber() ? 'พอดี' : formatBaht(v)}</button>)}
            </div>
          </div>
          <div>
            <label className="label">โอนเงิน / PromptPay</label>
            <div className="flex gap-2">
              <input className="input" inputMode="decimal" value={transfer} onChange={(e) => { setTransfer(e.target.value.replace(/[^\d.]/g, '')); setVerified(false); }} placeholder="0.00" />
              <button className="btn-secondary btn-sm whitespace-nowrap" onClick={() => { setTransfer(total.minus(cashApplied).toFixed(2)); setVerified(false); }}>โอนส่วนที่เหลือ</button>
            </div>
            {transferAmt.gt(0) && (
              <div className="mt-2 space-y-2 rounded-lg border border-sky-200 bg-sky-50 p-3">
                {qr ? <img src={qr} alt="PromptPay QR" className="mx-auto h-48 w-48" /> : <p className="text-xs text-slate-500">ตั้งค่า PromptPay ID ในหน้าตั้งค่าร้านเพื่อแสดง QR</p>}
                <input className="input" placeholder="เลขอ้างอิง/เวลาบนสลิป (ถ้ามี)" value={transferRef} onChange={(e) => setTransferRef(e.target.value)} />
                <label className="flex items-start gap-2 text-sm font-medium">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={verified} onChange={(e) => setVerified(e.target.checked)} data-testid="verify-transfer" />
                  ตรวจสอบสลิป/ยอดเงินเข้าบัญชีแล้ว ({baht(transferAmt.toFixed(2))})
                </label>
                <p className="text-xs text-slate-500">ระบบไม่ได้ตรวจสลิปอัตโนมัติ พนักงานต้องตรวจสอบเองก่อนยืนยัน</p>
              </div>
            )}
          </div>
        </div>
        <div className="space-y-3">
          <div className="rounded-xl bg-slate-50 p-4 text-sm">
            <div className="flex justify-between"><span>ยอดชำระ</span><span className="font-semibold">{baht(quote.total)}</span></div>
            <div className="flex justify-between"><span>เงินโอน</span><span>{baht(transferAmt.toFixed(2))}</span></div>
            <div className="flex justify-between"><span>เงินสด</span><span>{baht(cashAmt.toFixed(2))}</span></div>
            <div className="mt-2 flex justify-between border-t pt-2 text-2xl font-bold">
              {due.gt(0) ? <><span className="text-red-600">ค้างชำระ</span><span className="text-red-600 tabular-nums">{baht(due.toFixed(2))}</span></> : <><span>เงินทอน</span><span className="text-brand-700 tabular-nums" data-testid="change">{baht(change.toFixed(2))}</span></>}
            </div>
          </div>
          {due.gt(0) && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
              {customer ? (
                <>
                  <label className="flex items-center gap-2 font-medium"><input type="checkbox" className="h-5 w-5" checked={credit} onChange={(e) => setCredit(e.target.checked)} /> ขายเชื่อส่วนที่ค้าง ({baht(due.toFixed(2))}) ให้ {customer.name}</label>
                  {credit && (
                    <div className="mt-2">
                      <label className="label">วันครบกำหนดชำระ (ไม่ระบุ = ตามเครดิตลูกค้า)</label>
                      <input type="date" className="input" min={todayStr()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                      {customer.outstanding !== undefined && <p className="mt-1 text-xs">หนี้คงค้างปัจจุบัน {baht(customer.outstanding)} / วงเงิน {baht(customer.creditLimit)}</p>}
                    </div>
                  )}
                </>
              ) : (
                <p>ชำระไม่ครบ — หากต้องการขายเชื่อ ให้เลือกลูกค้าก่อน</p>
              )}
            </div>
          )}
          {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</div>}
        </div>
      </div>
    </Modal>
  );
  void toast;
}

function CustomerPicker({ onClose, onPick }: { onClose: () => void; onPick: (c: CustomerLite | null) => void }) {
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['customers-pick', q], queryFn: () => get<{ items: CustomerLite[] }>(`/customers${qs({ q, pageSize: 30 })}`) });
  return (
    <Modal open onClose={onClose} title="เลือกลูกค้า">
      <input className="input mb-3" autoFocus placeholder="ค้นหาชื่อ / เบอร์โทร" value={q} onChange={(e) => setQ(e.target.value)} />
      <button className="btn-secondary mb-2 w-full" onClick={() => onPick(null)}>ลูกค้าทั่วไป (ไม่ระบุ)</button>
      {list.isLoading ? <Spinner /> : list.error ? <p className="text-red-600">โหลดรายชื่อลูกค้าไม่ได้</p> : (
        <ul className="divide-y">
          {list.data?.items.map((c) => (
            <li key={c.id}>
              <button className="flex w-full justify-between px-2 py-2 text-left hover:bg-slate-50" onClick={() => onPick(c)}>
                <span><span className="font-medium">{c.name}</span> <span className="text-xs text-slate-500">{c.phone}</span></span>
                <span className="text-xs">{c.type === 'WHOLESALE' ? 'ลูกค้าส่ง' : 'ลูกค้าปลีก'}{c.outstanding && Number(c.outstanding) > 0 ? ` · ค้าง ${baht(c.outstanding)}` : ''}</span>
              </button>
            </li>
          ))}
          {list.data?.items.length === 0 && <li className="py-4 text-center text-slate-400">ไม่พบลูกค้า</li>}
        </ul>
      )}
    </Modal>
  );
}

function DoneModal({ done, onClose }: { done: { sale?: ReceiptSale & { id: string }; queued?: boolean; warnings?: string[] }; onClose: () => void }) {
  const { settings } = useApp();
  useEffect(() => {
    const h = (e: KeyboardEvent) => (e.key === 'Enter' || e.key === 'Escape') && onClose();
    const t = setTimeout(() => window.addEventListener('keydown', h), 300);
    return () => { clearTimeout(t); window.removeEventListener('keydown', h); };
  }, [onClose]);
  if (done.queued) {
    return (
      <Modal open onClose={onClose} title="บันทึกไว้ในเครื่อง — รอส่งเข้าระบบ" footer={<button className="btn-primary" onClick={onClose}>ตกลง</button>}>
        <div className="space-y-2 text-amber-800">
          <p className="flex items-center gap-2 font-semibold"><CloudOff /> ยังไม่ใช่การขายที่สำเร็จ</p>
          <p className="text-sm">ติดต่อ Server ไม่ได้ ระบบเก็บรายการนี้ไว้ในเครื่องเป็นสถานะ "รอซิงก์" และจะส่งเข้าระบบอัตโนมัติเมื่อ Server กลับมา หากสินค้าหรือราคาไม่ตรง ระบบจะแจ้งให้ตรวจสอบในหน้า "รายการรอซิงก์"</p>
          <p className="text-sm">ยังไม่สามารถพิมพ์ใบเสร็จได้จนกว่าจะบันทึกสำเร็จ</p>
        </div>
      </Modal>
    );
  }
  const s = done.sale!;
  return (
    <Modal open onClose={onClose} title="ขายสำเร็จ" footer={<>
      <AsyncButton className="btn-secondary" onClick={async () => { await printLines(saleReceiptLines(s, settings!), settings!); await post(`/sales/${s.id}/printed`); }}><Printer size={16} /> พิมพ์ใบเสร็จ</AsyncButton>
      <button className="btn-primary" onClick={onClose} autoFocus>บิลถัดไป (Enter)</button>
    </>}>
      <div className="text-center">
        <CheckCircle2 className="mx-auto text-brand-600" size={48} />
        <p className="mt-2 text-slate-500">เลขที่ {s.saleNo}</p>
        <p className="text-sm">ยอดสุทธิ {baht(s.total)}</p>
        {Number(s.changeAmount) > 0 && <p className="mt-2 text-4xl font-bold text-brand-700">ทอน {baht(s.changeAmount)}</p>}
        {Number(s.creditAmount) > 0 && <p className="mt-2 text-lg font-semibold text-amber-700">ค้างชำระ {baht(s.creditAmount)}</p>}
        {done.warnings?.map((w) => <p key={w} className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-800">{w}</p>)}
      </div>
    </Modal>
  );
}
