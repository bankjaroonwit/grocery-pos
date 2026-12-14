import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import JsBarcode from 'jsbarcode';
import { Download, Plus, Tag, Trash2, Upload } from 'lucide-react';
import { downloadUrl, get, post, put, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDateTime, formatQty } from '../lib/format';
import { printHtml } from '../lib/receipt';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, Field, Modal, PageHeader, Pagination, QueryView, useToast } from '../components/ui';
import { uploadUrl } from '../lib/demo';

interface Ref { id: string; name: string }
interface PriceRow { tier: 'RETAIL' | 'WHOLESALE'; minQty: string; price: string }
interface PUnit { id: string; unitId: string; factor: string; isBase: boolean; isSaleEnabled: boolean; isPurchaseDefault: boolean; unit: { name: string }; barcodes: { id: string; code: string }[]; prices: PriceRow[] }
export interface Product {
  id: string; sku: string; name: string; description: string | null; categoryId: string | null; brandId: string | null; imagePath: string | null;
  reorderLevel: string; trackExpiry: boolean; isActive: boolean; category: Ref | null; brand: Ref | null; baseUnit: Ref;
  balance: { qtyOnHand: string; averageCost?: string } | null; units: PUnit[];
}

export function useRefs() {
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => get<Ref[]>('/catalog/categories') });
  const units = useQuery({ queryKey: ['units'], queryFn: () => get<(Ref & { allowDecimal: boolean })[]>('/catalog/units') });
  const brands = useQuery({ queryKey: ['brands'], queryFn: () => get<Ref[]>('/catalog/brands') });
  return { categories: categories.data ?? [], units: units.data ?? [], brands: brands.data ?? [], reload: () => { categories.refetch(); units.refetch(); brands.refetch(); } };
}

export function ProductsPage() {
  const { can } = useApp();
  const [q, setQ] = useState('');
  const [categoryId, setCat] = useState('');
  const [status, setStatus] = useState('active');
  const [stock, setStock] = useState('all');
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [labels, setLabels] = useState<Product | null>(null);
  const refs = useRefs();
  const list = useQuery({ queryKey: ['products', q, categoryId, status, stock, page], queryFn: () => get<{ total: number; pageSize: number; items: Product[] }>(`/catalog/products${qs({ q, categoryId, status, stock, page, pageSize: 50 })}`) });
  const canCost = can('products.view_cost');
  return (
    <Page>
      <PageHeader title="สินค้า" actions={<>
        <button className="btn-secondary" onClick={() => downloadUrl('/catalog/products/export?format=xlsx')}><Download size={16} /> Excel</button>
        <button className="btn-secondary" onClick={() => downloadUrl('/catalog/products/export?format=csv')}><Download size={16} /> CSV</button>
        {can('products.manage') && <button className="btn-secondary" onClick={() => setImportOpen(true)}><Upload size={16} /> นำเข้า</button>}
        {can('products.manage') && <button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} /> เพิ่มสินค้า</button>}
      </>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input w-64" placeholder="ค้นหาชื่อ / SKU / บาร์โค้ด" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input w-44" value={categoryId} onChange={(e) => { setCat(e.target.value); setPage(1); }}><option value="">ทุกหมวดหมู่</option>{refs.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select className="input w-36" value={status} onChange={(e) => setStatus(e.target.value)}><option value="active">ใช้งาน</option><option value="inactive">ปิดใช้งาน</option><option value="all">ทั้งหมด</option></select>
        <select className="input w-36" value={stock} onChange={(e) => setStock(e.target.value)}><option value="all">ทุกสต็อก</option><option value="low">ใกล้หมด</option><option value="out">หมดสต็อก</option></select>
      </div>
      <div className="card overflow-x-auto">
        <QueryView q={list} empty={(d) => !d.items.length}>
          {(d) => (
            <>
              <table className="table-base">
                <thead><tr><th></th><th>SKU</th><th>ชื่อสินค้า</th><th>หมวด</th><th className="num">คงเหลือ</th>{canCost && <th className="num">ต้นทุนเฉลี่ย</th>}<th className="num">ราคาปลีก</th><th className="num">ราคาส่ง</th><th>บาร์โค้ด</th><th></th></tr></thead>
                <tbody className="divide-y">
                  {d.items.map((p) => {
                    const base = p.units.find((u) => u.isBase);
                    const price = (t: string) => base?.prices.find((x) => x.tier === t && Number(x.minQty) === 1)?.price;
                    const qty = Number(p.balance?.qtyOnHand ?? 0);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td>{p.imagePath ? <img src={uploadUrl(p.imagePath)} alt="" className="h-10 w-10 rounded object-cover" /> : <div className="h-10 w-10 rounded bg-slate-100" />}</td>
                        <td className="font-mono text-xs">{p.sku}</td>
                        <td><div className="font-medium">{p.name}</div>{!p.isActive && <Badge color="red">ปิดใช้งาน</Badge>}{p.trackExpiry && <Badge color="blue">ติดตามวันหมดอายุ</Badge>}</td>
                        <td>{p.category?.name ?? '-'}</td>
                        <td className={`num ${qty <= 0 ? 'text-red-600' : qty <= Number(p.reorderLevel) ? 'text-amber-600' : ''}`}>{formatQty(qty)} {p.baseUnit.name}</td>
                        {canCost && <td className="num">{baht(p.balance?.averageCost ?? 0)}</td>}
                        <td className="num">{price('RETAIL') ? baht(price('RETAIL')) : '-'}</td>
                        <td className="num">{price('WHOLESALE') ? baht(price('WHOLESALE')) : '-'}</td>
                        <td className="text-xs">{p.units.flatMap((u) => u.barcodes.map((b) => b.code)).slice(0, 2).join(', ')}</td>
                        <td className="whitespace-nowrap">
                          <button className="btn-ghost btn-sm" onClick={() => setLabels(p)} title="พิมพ์ป้ายบาร์โค้ด"><Tag size={14} /></button>
                          <button className="btn-secondary btn-sm" onClick={() => setEdit(p)}>{can('products.manage') ? 'แก้ไข' : 'ดู'}</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Pagination page={page} pageSize={d.pageSize} total={d.total} onChange={setPage} />
            </>
          )}
        </QueryView>
      </div>
      {edit && <ProductForm product={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.refetch(); }} />}
      {importOpen && <ImportModal onClose={() => { setImportOpen(false); list.refetch(); refs.reload(); }} />}
      {labels && <LabelModal product={labels} onClose={() => setLabels(null)} />}
    </Page>
  );
}

interface UnitForm { unitId: string; factor: string; isBase: boolean; isSaleEnabled: boolean; isPurchaseDefault: boolean; barcodes: string[]; generateBarcode: boolean; prices: PriceRow[] }

function ProductForm({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const { can } = useApp();
  const toast = useToast();
  const qc = useQueryClient();
  const refs = useRefs();
  const readOnly = !can('products.manage');
  const [f, setF] = useState({
    sku: product?.sku ?? '', name: product?.name ?? '', description: product?.description ?? '', categoryId: product?.categoryId ?? '', brandId: product?.brandId ?? '',
    reorderLevel: product?.reorderLevel ?? '0', trackExpiry: product?.trackExpiry ?? false, isActive: product?.isActive ?? true,
  });
  const [units, setUnits] = useState<UnitForm[]>(
    product
      ? product.units.filter((u) => u.isSaleEnabled || u.isBase).map((u) => ({ unitId: u.unitId, factor: String(u.factor), isBase: u.isBase, isSaleEnabled: u.isSaleEnabled, isPurchaseDefault: u.isPurchaseDefault, barcodes: u.barcodes.map((b) => b.code), generateBarcode: false, prices: u.prices.map((p) => ({ tier: p.tier, minQty: String(p.minQty), price: String(p.price) })) }))
      : [],
  );
  const [opening, setOpening] = useState({ qty: '', unitCost: '', expDate: '', lotNo: '' });
  const [newCat, setNewCat] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const history = useQuery({ queryKey: ['price-history', product?.id], queryFn: () => get<{ id: string; tier: string; minQty: string; price: string; effectiveFrom: string; effectiveTo: string | null; productUnit: { unit: { name: string } } }[]>(`/catalog/products/${product!.id}/price-history`), enabled: !!product });

  useEffect(() => {
    if (!product && units.length === 0 && refs.units.length) {
      const piece = refs.units.find((u) => u.name === 'ชิ้น') ?? refs.units[0];
      setUnits([{ unitId: piece.id, factor: '1', isBase: true, isSaleEnabled: true, isPurchaseDefault: false, barcodes: [], generateBarcode: false, prices: [{ tier: 'RETAIL', minQty: '1', price: '' }] }]);
    }
  }, [refs.units, product, units.length]);

  const setUnit = (i: number, patch: Partial<UnitForm>) => setUnits((u) => u.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const save = async () => {
    const body = {
      ...f, sku: f.sku || null, categoryId: f.categoryId || null, brandId: f.brandId || null, description: f.description || null,
      units: units.map((u) => ({ ...u, barcodes: u.barcodes.filter(Boolean), prices: u.prices.filter((p) => p.price !== '') })),
      ...(product ? {} : { openingStock: opening.qty ? { qty: opening.qty, unitCost: opening.unitCost || '0', expDate: opening.expDate || null, lotNo: opening.lotNo || null } : null }),
    };
    const saved = product ? await put<Product>(`/catalog/products/${product.id}`, body) : await post<Product>('/catalog/products', body);
    const file = fileRef.current?.files?.[0];
    if (file) {
      const fd = new FormData();
      fd.append('image', file);
      await post(`/catalog/products/${saved.id}/image`, fd);
    }
    toast.success('บันทึกสินค้าแล้ว');
    qc.invalidateQueries({ queryKey: ['products'] });
    onSaved();
  };
  const addCategory = async () => {
    if (!newCat.trim()) return;
    const c = await post<Ref>('/catalog/categories', { name: newCat.trim() });
    refs.reload();
    setF({ ...f, categoryId: c.id });
    setNewCat('');
  };
  const toggleActive = async () => {
    await post(`/catalog/products/${product!.id}/status`, { isActive: !product!.isActive });
    toast.success(product!.isActive ? 'ปิดใช้งานสินค้าแล้ว' : 'เปิดใช้งานสินค้าแล้ว');
    onSaved();
  };

  return (
    <Modal open onClose={onClose} size="xl" title={product ? `สินค้า: ${product.name}` : 'เพิ่มสินค้าใหม่'}
      footer={!readOnly && <>
        {product && <AsyncButton className="btn-secondary" onClick={toggleActive}>{product.isActive ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}</AsyncButton>}
        <button className="btn-secondary" onClick={onClose}>ยกเลิก</button>
        <AsyncButton onClick={save} disabled={!f.name.trim() || !units.length}>บันทึก</AsyncButton>
      </>}>
      <fieldset disabled={readOnly} className="space-y-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="ชื่อสินค้า *" className="md:col-span-2"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
          <Field label="SKU" hint="เว้นว่างเพื่อสร้างอัตโนมัติ"><input className="input" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
          <Field label="หมวดหมู่">
            <div className="flex gap-1">
              <select className="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">-</option>{refs.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </div>
            <div className="mt-1 flex gap-1"><input className="input py-1 text-xs" placeholder="หมวดใหม่" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><AsyncButton className="btn-secondary btn-sm" onClick={addCategory}>เพิ่ม</AsyncButton></div>
          </Field>
          <Field label="ยี่ห้อ"><select className="input" value={f.brandId} onChange={(e) => setF({ ...f, brandId: e.target.value })}><option value="">-</option>{refs.brands.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="แจ้งเตือนเมื่อเหลือ ≤ (หน่วยฐาน)"><input className="input" inputMode="decimal" value={f.reorderLevel} onChange={(e) => setF({ ...f, reorderLevel: e.target.value })} /></Field>
          <Field label="รูปสินค้า"><input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="input" /></Field>
          <Field label="รายละเอียด" className="md:col-span-2"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.trackExpiry} onChange={(e) => setF({ ...f, trackExpiry: e.target.checked })} /> ติดตามวันหมดอายุ (ต้องระบุวันหมดอายุทุกครั้งที่รับเข้า)</label>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between"><h3 className="font-semibold">หน่วยนับ ราคา และบาร์โค้ด</h3>
            <button className="btn-secondary btn-sm" onClick={() => setUnits([...units, { unitId: '', factor: '', isBase: false, isSaleEnabled: true, isPurchaseDefault: false, barcodes: [], generateBarcode: false, prices: [{ tier: 'RETAIL', minQty: '1', price: '' }] }])}><Plus size={14} /> เพิ่มหน่วย (เช่น แพ็ค/ลัง)</button></div>
          <p className="mb-2 text-xs text-slate-500">หน่วยฐาน = หน่วยเล็กที่สุดที่ใช้นับสต็อก (factor = 1) · หน่วยอื่นระบุว่าเท่ากับหน่วยฐานกี่หน่วย เช่น ลัง = 24 ชิ้น</p>
          <div className="space-y-3">
            {units.map((u, i) => (
              <div key={i} className="rounded-lg border p-3">
                <div className="grid gap-2 md:grid-cols-5">
                  <Field label="หน่วย"><select className="input" value={u.unitId} onChange={(e) => setUnit(i, { unitId: e.target.value })}><option value="">เลือก</option>{refs.units.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
                  <Field label="= หน่วยฐานกี่หน่วย"><input className="input" inputMode="decimal" value={u.factor} disabled={u.isBase} onChange={(e) => setUnit(i, { factor: e.target.value })} /></Field>
                  <label className="flex items-center gap-2 text-sm"><input type="radio" checked={u.isBase} onChange={() => setUnits(units.map((x, j) => ({ ...x, isBase: j === i, factor: j === i ? '1' : x.factor })))} /> หน่วยฐาน</label>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={u.isPurchaseDefault} onChange={(e) => setUnit(i, { isPurchaseDefault: e.target.checked })} /> หน่วยซื้อหลัก</label>
                  {!u.isBase && <button className="btn-ghost btn-sm self-end text-red-600" onClick={() => setUnits(units.filter((_, j) => j !== i))}><Trash2 size={14} /> ลบหน่วย</button>}
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  <div>
                    <div className="label">ราคาขาย</div>
                    {u.prices.map((p, k) => (
                      <div key={k} className="mb-1 flex gap-1">
                        <select className="input w-28" value={p.tier} onChange={(e) => setUnit(i, { prices: u.prices.map((x, m) => (m === k ? { ...x, tier: e.target.value as 'RETAIL' } : x)) })}><option value="RETAIL">ปลีก</option><option value="WHOLESALE">ส่ง</option></select>
                        <input className="input w-24" placeholder="ซื้อ ≥" inputMode="decimal" value={p.minQty} onChange={(e) => setUnit(i, { prices: u.prices.map((x, m) => (m === k ? { ...x, minQty: e.target.value } : x)) })} title="จำนวนขั้นต่ำ (ราคาตามจำนวน)" />
                        <input className="input" placeholder="ราคา" inputMode="decimal" value={p.price} onChange={(e) => setUnit(i, { prices: u.prices.map((x, m) => (m === k ? { ...x, price: e.target.value } : x)) })} />
                        <button className="btn-ghost btn-sm" onClick={() => setUnit(i, { prices: u.prices.filter((_, m) => m !== k) })} aria-label="ลบราคา"><Trash2 size={14} /></button>
                      </div>
                    ))}
                    <button className="btn-ghost btn-sm" onClick={() => setUnit(i, { prices: [...u.prices, { tier: 'WHOLESALE', minQty: '1', price: '' }] })}>+ เพิ่มราคา (ส่ง/ตามจำนวน)</button>
                  </div>
                  <div>
                    <div className="label">บาร์โค้ด (หลายรหัสได้)</div>
                    {u.barcodes.map((b, k) => (
                      <div key={k} className="mb-1 flex gap-1"><input className="input font-mono" value={b} onChange={(e) => setUnit(i, { barcodes: u.barcodes.map((x, m) => (m === k ? e.target.value : x)) })} /><button className="btn-ghost btn-sm" onClick={() => setUnit(i, { barcodes: u.barcodes.filter((_, m) => m !== k) })}><Trash2 size={14} /></button></div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <button className="btn-ghost btn-sm" onClick={() => setUnit(i, { barcodes: [...u.barcodes, ''] })}>+ เพิ่มบาร์โค้ด</button>
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={u.generateBarcode} onChange={(e) => setUnit(i, { generateBarcode: e.target.checked })} /> สร้างบาร์โค้ดภายในร้านอัตโนมัติ</label>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {!product && can('inventory.adjust') && (
          <div className="rounded-lg border border-dashed p-3">
            <h3 className="mb-2 font-semibold">ยอดยกมา (ถ้ามีสินค้าอยู่แล้ว)</h3>
            <div className="grid gap-2 md:grid-cols-4">
              <Field label="จำนวน (หน่วยฐาน)"><input className="input" inputMode="decimal" value={opening.qty} onChange={(e) => setOpening({ ...opening, qty: e.target.value })} /></Field>
              <Field label="ต้นทุนต่อหน่วยฐาน"><input className="input" inputMode="decimal" value={opening.unitCost} onChange={(e) => setOpening({ ...opening, unitCost: e.target.value })} /></Field>
              <Field label="วันหมดอายุ"><input type="date" className="input" value={opening.expDate} onChange={(e) => setOpening({ ...opening, expDate: e.target.value })} /></Field>
              <Field label="เลขล็อต"><input className="input" value={opening.lotNo} onChange={(e) => setOpening({ ...opening, lotNo: e.target.value })} /></Field>
            </div>
          </div>
        )}
      </fieldset>
      {product && history.data && history.data.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold">ประวัติการเปลี่ยนราคา ({history.data.length})</summary>
          <table className="table-base mt-2"><thead><tr><th>หน่วย</th><th>ระดับ</th><th className="num">ขั้นต่ำ</th><th className="num">ราคา</th><th>เริ่ม</th><th>สิ้นสุด</th></tr></thead>
            <tbody className="divide-y">{history.data.map((h) => <tr key={h.id}><td>{h.productUnit.unit.name}</td><td>{h.tier === 'RETAIL' ? 'ปลีก' : 'ส่ง'}</td><td className="num">{formatQty(h.minQty)}</td><td className="num">{baht(h.price)}</td><td>{fmtDateTime(h.effectiveFrom)}</td><td>{h.effectiveTo ? fmtDateTime(h.effectiveTo) : <Badge color="green">ปัจจุบัน</Badge>}</td></tr>)}</tbody></table>
        </details>
      )}
    </Modal>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [res, setRes] = useState<{ created: number; updated: number; errors: { row: number; sku: string; message?: string }[] } | null>(null);
  const run = async () => {
    const f = fileRef.current?.files?.[0];
    if (!f) throw new Error('กรุณาเลือกไฟล์');
    const fd = new FormData();
    fd.append('file', f);
    setRes(await post('/catalog/products/import', fd));
  };
  return (
    <Modal open onClose={onClose} title="นำเข้าสินค้าจาก CSV / Excel" footer={<><button className="btn-secondary" onClick={onClose}>ปิด</button><AsyncButton onClick={run}>นำเข้า</AsyncButton></>}>
      <p className="mb-2 text-sm text-slate-600">คอลัมน์ (แถวแรกเป็นหัวตาราง): <code className="text-xs">sku, name, category, brand, unit, barcode, retail_price, wholesale_price, reorder_level, track_expiry, opening_qty, cost, exp_date</code></p>
      <ul className="mb-3 list-disc pl-5 text-xs text-slate-500">
        <li>SKU ที่มีอยู่แล้ว = อัปเดตชื่อ/หมวด/ราคา (ไม่เปลี่ยนสต็อก)</li>
        <li>หลายบาร์โค้ดคั่นด้วย | · track_expiry ใส่ Y/N · exp_date รูปแบบ YYYY-MM-DD</li>
        <li>ดาวน์โหลดไฟล์ส่งออกไปใช้เป็นแม่แบบได้</li>
      </ul>
      <input ref={fileRef} type="file" accept=".csv,.xlsx" className="input" />
      {res && (
        <div className="mt-3 text-sm">
          <p>สร้างใหม่ {res.created} · อัปเดต {res.updated} · ผิดพลาด {res.errors.length}</p>
          {res.errors.length > 0 && <ul className="mt-2 max-h-48 overflow-y-auto text-xs text-red-600">{res.errors.map((e) => <li key={e.row}>แถว {e.row} ({e.sku}): {e.message}</li>)}</ul>}
        </div>
      )}
    </Modal>
  );
}

function LabelModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const codes = product.units.flatMap((u) => u.barcodes.map((b) => ({ code: b.code, unit: u.unit.name, price: u.prices.find((p) => p.tier === 'RETAIL' && Number(p.minQty) === 1)?.price })));
  const [sel, setSel] = useState(codes[0]?.code ?? '');
  const [count, setCount] = useState(1);
  const svgRef = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (svgRef.current && sel) {
      try { JsBarcode(svgRef.current, sel, { format: /^\d{13}$/.test(sel) ? 'EAN13' : 'CODE128', height: 50, fontSize: 14, margin: 4 }); } catch { /* รหัสไม่ถูกต้องสำหรับรูปแบบ */ }
    }
  }, [sel]);
  const c = codes.find((x) => x.code === sel);
  const print = () => {
    const svg = svgRef.current?.outerHTML ?? '';
    const one = `<div style="width:50mm;height:30mm;padding:1mm;box-sizing:border-box;text-align:center;font-family:Tahoma;page-break-after:always;overflow:hidden"><div style="font-size:10px;white-space:nowrap;overflow:hidden">${product.name.replace(/</g, '&lt;')}</div>${svg.replace('<svg', '<svg style="max-width:100%;height:16mm"')}<div style="font-size:12px;font-weight:bold">${c?.price ? '฿' + c.price : ''}</div></div>`;
    printHtml(`<style>@page{size:50mm 30mm;margin:0}</style>${one.repeat(Math.max(1, Math.min(200, count)))}`);
  };
  return (
    <Modal open onClose={onClose} title="พิมพ์ป้ายบาร์โค้ด" footer={<><button className="btn-secondary" onClick={onClose}>ปิด</button><button className="btn-primary" onClick={print} disabled={!sel}>พิมพ์</button></>}>
      {codes.length === 0 ? <p className="text-slate-500">สินค้านี้ยังไม่มีบาร์โค้ด — แก้ไขสินค้าแล้วเลือก "สร้างบาร์โค้ดภายในร้านอัตโนมัติ"</p> : (
        <div className="space-y-3">
          <select className="input" value={sel} onChange={(e) => setSel(e.target.value)}>{codes.map((x) => <option key={x.code} value={x.code}>{x.code} ({x.unit})</option>)}</select>
          <div className="flex justify-center rounded border p-2"><svg ref={svgRef} /></div>
          <Field label="จำนวนป้าย"><input type="number" className="input" min={1} max={200} value={count} onChange={(e) => setCount(Number(e.target.value))} /></Field>
          <p className="text-xs text-slate-500">ขนาดป้าย 50×30 มม. (เครื่องพิมพ์สติกเกอร์) หรือพิมพ์บนกระดาษทั่วไป</p>
        </div>
      )}
    </Modal>
  );
}
