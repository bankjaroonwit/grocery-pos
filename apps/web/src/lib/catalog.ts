import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PricingUnit } from '@grocery-pos/shared';
import { normalizeBarcode } from '@grocery-pos/shared';
import { get } from './api';
import { Catalog, CatalogProduct, CatalogUnit, loadCatalog, saveCatalog } from './offline';

/** รายการสินค้าสำหรับ POS: โหลดจาก server แล้วเก็บใน IndexedDB (ใช้ต่อได้เมื่อ server ล่ม) */
export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [stale, setStale] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const c = await get<Catalog>('/catalog/pos/catalog');
      await saveCatalog(c);
      setCatalog(c);
      setStale(false);
    } catch {
      const cached = await loadCatalog();
      if (cached) setCatalog(cached);
      setStale(true);
    }
  }, []);
  useEffect(() => {
    loadCatalog().then((c) => c && setCatalog((cur) => cur ?? c));
    refresh();
    const t = setInterval(refresh, 5 * 60 * 1000);
    const onBack = () => refresh();
    window.addEventListener('server:back', onBack);
    return () => {
      clearInterval(t);
      window.removeEventListener('server:back', onBack);
    };
  }, [refresh]);

  const index = useMemo(() => {
    const byCode = new Map<string, { product: CatalogProduct; unit: CatalogUnit }>();
    const units = new Map<string, PricingUnit & { product: CatalogProduct; unit: CatalogUnit }>();
    for (const p of catalog?.products ?? []) {
      for (const u of p.units) {
        units.set(u.id, { productUnitId: u.id, productId: p.id, categoryId: p.categoryId, factor: String(u.factor), prices: u.prices.map((x) => ({ tier: x.tier, minQty: String(x.minQty), price: String(x.price) })), product: p, unit: u });
        for (const b of u.barcodes) byCode.set(b.code, { product: p, unit: u });
      }
      const base = p.units.find((u) => u.isBase) ?? p.units[0];
      if (base && !byCode.has(p.sku)) byCode.set(p.sku, { product: p, unit: base });
    }
    return { byCode, units };
  }, [catalog]);

  const findByCode = useCallback((raw: string) => index.byCode.get(normalizeBarcode(raw)) ?? null, [index]);
  const search = useCallback(
    (q: string, limit = 30) => {
      const s = q.trim().toLowerCase();
      if (!s) return [];
      return (catalog?.products ?? []).filter((p) => p.name.toLowerCase().includes(s) || p.sku.toLowerCase().includes(s) || p.units.some((u) => u.barcodes.some((b) => b.code.includes(s)))).slice(0, limit);
    },
    [catalog],
  );
  return { catalog, stale, refresh, findByCode, search, units: index.units };
}
