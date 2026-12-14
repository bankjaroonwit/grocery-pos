import { Prisma } from '@prisma/client';
import { dec, money } from '@grocery-pos/shared';
import { prisma } from '../db';
import { addDays, bangkokRange, bangkokToday, monthStart } from '../lib/dates';
import { getSetting } from '../lib/settings';

/**
 * สูตรรายงาน (ใช้เหมือนกันทั้งระบบ):
 *  ยอดขายสุทธิ   = ยอดบิลขาย (ไม่รวมบิลยกเลิก) − มูลค่ารับคืน
 *  ต้นทุนขาย     = ต้นทุน ณ เวลาขาย (unit_cost_snapshot) − ต้นทุนของที่รับคืนเข้าสต็อก (RESTOCK)
 *                  (ของรับคืนที่เสียหาย ต้นทุนยังนับเป็นต้นทุนขาย/ความเสียหาย)
 *  กำไรขั้นต้น   = ยอดขายสุทธิ − ต้นทุนขาย
 *  กำไรสุทธิ     = กำไรขั้นต้น − ค่าใช้จ่าย (ไม่รวมรายการที่ยกเลิก)
 *  การรับชำระหนี้ ไม่ถือเป็นรายได้จากการขาย (รับรู้รายได้ไปแล้วตอนขายเชื่อ)
 */
export const PROFIT_FORMULA = {
  netSales: 'ยอดขายสุทธิ = ยอดขายตามบิล (ไม่รวมบิลที่ยกเลิก) − มูลค่าสินค้ารับคืน',
  cogs: 'ต้นทุนขาย = ต้นทุน ณ เวลาขาย − ต้นทุนสินค้ารับคืนเข้าสต็อก',
  grossProfit: 'กำไรขั้นต้น = ยอดขายสุทธิ − ต้นทุนขาย',
  netProfit: 'กำไรสุทธิ = กำไรขั้นต้น − ค่าใช้จ่าย',
  note: 'การรับชำระหนี้ไม่นับเป็นยอดขายซ้ำ (รับรู้ยอดขายแล้วตั้งแต่วันที่ขายเชื่อ)',
};

type Period = 'day' | 'month' | 'year';
const FMT: Record<Period, string> = { day: 'YYYY-MM-DD', month: 'YYYY-MM', year: 'YYYY' };

export async function profitSummary(from: string, to: string, period: Period = 'day') {
  const { start, end } = bangkokRange(from, to);
  const fmt = FMT[period];
  const rows = await prisma.$queryRaw<
    { period: string; bills: number; sales: Prisma.Decimal; cost: Prisma.Decimal; discount: Prisma.Decimal; returns: Prisma.Decimal; returned_cost: Prisma.Decimal; expenses: Prisma.Decimal; credit: Prisma.Decimal }[]
  >`
    WITH s AS (
      SELECT to_char(sold_at AT TIME ZONE 'Asia/Bangkok', ${fmt}) p, COUNT(*)::int bills, SUM(total) sales, SUM(total_cost) cost,
             SUM(line_discount_total + bill_discount) discount, SUM(credit_amount) credit
      FROM sales WHERE status = 'COMPLETED' AND sold_at >= ${start} AND sold_at < ${end} GROUP BY 1),
    r AS (
      SELECT to_char(sr.created_at AT TIME ZONE 'Asia/Bangkok', ${fmt}) p, SUM(sri.amount) returns,
             SUM(CASE WHEN sri.disposition = 'RESTOCK' THEN sri.cost_total ELSE 0 END) returned_cost
      FROM sale_returns sr JOIN sale_return_items sri ON sri.sale_return_id = sr.id
      WHERE sr.created_at >= ${start} AND sr.created_at < ${end} GROUP BY 1),
    e AS (
      SELECT to_char(paid_date, ${fmt}) p, SUM(amount) expenses FROM expenses
      WHERE voided_at IS NULL AND paid_date >= ${from}::date AND paid_date <= ${to}::date GROUP BY 1),
    keys AS (SELECT p FROM s UNION SELECT p FROM r UNION SELECT p FROM e)
    SELECT k.p period, COALESCE(s.bills, 0) bills, COALESCE(s.sales, 0) sales, COALESCE(s.cost, 0) cost, COALESCE(s.discount, 0) discount,
           COALESCE(r.returns, 0) returns, COALESCE(r.returned_cost, 0) returned_cost, COALESCE(e.expenses, 0) expenses, COALESCE(s.credit, 0) credit
    FROM keys k LEFT JOIN s ON s.p = k.p LEFT JOIN r ON r.p = k.p LEFT JOIN e ON e.p = k.p ORDER BY k.p`;
  const out = rows.map((r) => {
    const netSales = dec(r.sales).minus(dec(r.returns));
    const cogs = dec(r.cost).minus(dec(r.returned_cost));
    const gross = netSales.minus(cogs);
    return {
      period: r.period,
      bills: r.bills,
      grossSales: money(r.sales).toFixed(2),
      discounts: money(r.discount).toFixed(2),
      returns: money(r.returns).toFixed(2),
      netSales: money(netSales).toFixed(2),
      cogs: money(cogs).toFixed(2),
      grossProfit: money(gross).toFixed(2),
      grossMarginPct: netSales.isZero() ? '0.00' : gross.div(netSales).times(100).toFixed(2),
      expenses: money(r.expenses).toFixed(2),
      netProfit: money(gross.minus(dec(r.expenses))).toFixed(2),
      creditSales: money(r.credit).toFixed(2),
    };
  });
  const totals = out.reduce(
    (a, r) => {
      for (const k of ['grossSales', 'discounts', 'returns', 'netSales', 'cogs', 'grossProfit', 'expenses', 'netProfit', 'creditSales'] as const) a[k] = money(dec(a[k]).plus(dec(r[k]))).toFixed(2);
      a.bills += r.bills;
      return a;
    },
    { bills: 0, grossSales: '0', discounts: '0', returns: '0', netSales: '0', cogs: '0', grossProfit: '0', expenses: '0', netProfit: '0', creditSales: '0' },
  );
  return { rows: out, totals, formula: PROFIT_FORMULA };
}

export async function salesByProduct(from: string, to: string) {
  const { start, end } = bangkokRange(from, to);
  return prisma.$queryRaw<unknown[]>`
    WITH sold AS (
      SELECT si.product_id, SUM(si.base_qty) qty, SUM(si.net_amount) revenue, SUM(si.cost_total) cost
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      WHERE s.status = 'COMPLETED' AND s.sold_at >= ${start} AND s.sold_at < ${end} GROUP BY 1),
    ret AS (
      SELECT si.product_id, SUM(sri.base_qty) qty, SUM(sri.amount) amount,
             SUM(CASE WHEN sri.disposition = 'RESTOCK' THEN sri.cost_total ELSE 0 END) cost
      FROM sale_return_items sri JOIN sale_returns sr ON sr.id = sri.sale_return_id JOIN sale_items si ON si.id = sri.sale_item_id
      WHERE sr.created_at >= ${start} AND sr.created_at < ${end} GROUP BY 1)
    SELECT p.id product_id, p.sku, p.name, c.name category, u.name unit,
      (COALESCE(sold.qty,0) - COALESCE(ret.qty,0))::text qty,
      ROUND(COALESCE(sold.revenue,0) - COALESCE(ret.amount,0), 2)::text revenue,
      ROUND(COALESCE(sold.cost,0) - COALESCE(ret.cost,0), 2)::text cost,
      ROUND((COALESCE(sold.revenue,0) - COALESCE(ret.amount,0)) - (COALESCE(sold.cost,0) - COALESCE(ret.cost,0)), 2)::text profit
    FROM products p LEFT JOIN categories c ON c.id = p.category_id JOIN units u ON u.id = p.base_unit_id
    LEFT JOIN sold ON sold.product_id = p.id LEFT JOIN ret ON ret.product_id = p.id
    WHERE sold.product_id IS NOT NULL OR ret.product_id IS NOT NULL
    ORDER BY (COALESCE(sold.revenue,0) - COALESCE(ret.amount,0)) DESC`;
}

export async function salesByCategory(from: string, to: string) {
  const rows = (await salesByProduct(from, to)) as { category: string | null; revenue: string; cost: string; profit: string; qty: string }[];
  const map = new Map<string, { category: string; revenue: ReturnType<typeof dec>; cost: ReturnType<typeof dec>; profit: ReturnType<typeof dec> }>();
  for (const r of rows) {
    const k = r.category ?? 'ไม่ระบุหมวดหมู่';
    const m = map.get(k) ?? { category: k, revenue: dec(0), cost: dec(0), profit: dec(0) };
    m.revenue = m.revenue.plus(dec(r.revenue));
    m.cost = m.cost.plus(dec(r.cost));
    m.profit = m.profit.plus(dec(r.profit));
    map.set(k, m);
  }
  return [...map.values()]
    .map((m) => ({ category: m.category, revenue: money(m.revenue).toFixed(2), cost: money(m.cost).toFixed(2), profit: money(m.profit).toFixed(2) }))
    .sort((a, b) => Number(b.revenue) - Number(a.revenue));
}

export async function salesByCashier(from: string, to: string) {
  const { start, end } = bangkokRange(from, to);
  return prisma.$queryRaw<unknown[]>`
    SELECT u.full_name cashier, COUNT(*)::int bills, ROUND(SUM(s.total),2)::text total, ROUND(SUM(s.total - s.total_cost),2)::text profit
    FROM sales s JOIN users u ON u.id = s.cashier_id
    WHERE s.status = 'COMPLETED' AND s.sold_at >= ${start} AND s.sold_at < ${end}
    GROUP BY u.full_name ORDER BY SUM(s.total) DESC`;
}

export async function salesByPaymentMethod(from: string, to: string) {
  const { start, end } = bangkokRange(from, to);
  const pay = await prisma.$queryRaw<{ kind: string; method: string; amount: Prisma.Decimal; count: number }[]>`
    SELECT p.kind::text kind, p.method::text method, SUM(p.amount) amount, COUNT(*)::int count FROM payments p
    LEFT JOIN sales s ON s.id = p.sale_id
    WHERE p.voided_at IS NULL AND p.created_at >= ${start} AND p.created_at < ${end}
    GROUP BY 1, 2`;
  const credit = await prisma.$queryRaw<{ amount: Prisma.Decimal; count: number }[]>`
    SELECT COALESCE(SUM(credit_amount),0) amount, COUNT(*) FILTER (WHERE credit_amount > 0)::int count FROM sales
    WHERE status = 'COMPLETED' AND sold_at >= ${start} AND sold_at < ${end}`;
  const refunds = await prisma.$queryRaw<{ method: string; amount: Prisma.Decimal }[]>`
    SELECT method::text method, SUM(amount) amount FROM refunds WHERE created_at >= ${start} AND created_at < ${end} GROUP BY 1`;
  const get = (kind: string, method: string) => money(dec(pay.find((p) => p.kind === kind && p.method === method)?.amount)).toFixed(2);
  const refund = (m: string) => money(dec(refunds.find((r) => r.method === m)?.amount)).toFixed(2);
  return {
    salesCash: get('SALE', 'CASH'),
    salesTransfer: get('SALE', 'TRANSFER'),
    salesCredit: money(dec(credit[0]?.amount)).toFixed(2),
    creditBills: credit[0]?.count ?? 0,
    debtCollectedCash: get('DEBT_COLLECTION', 'CASH'),
    debtCollectedTransfer: get('DEBT_COLLECTION', 'TRANSFER'),
    refundCash: refund('CASH'),
    refundTransfer: refund('TRANSFER'),
    netCashReceived: money(dec(get('SALE', 'CASH')).plus(dec(get('DEBT_COLLECTION', 'CASH'))).minus(dec(refund('CASH')))).toFixed(2),
    netTransferReceived: money(dec(get('SALE', 'TRANSFER')).plus(dec(get('DEBT_COLLECTION', 'TRANSFER'))).minus(dec(refund('TRANSFER')))).toFixed(2),
  };
}

export async function inventoryValuation() {
  return prisma.$queryRaw<unknown[]>`
    SELECT p.id product_id, p.sku, p.name, c.name category, u.name unit, b.qty_on_hand::text qty, b.average_cost::text average_cost,
      ROUND(b.qty_on_hand * b.average_cost, 2)::text value, p.reorder_level::text reorder_level
    FROM products p JOIN inventory_balances b ON b.product_id = p.id JOIN units u ON u.id = p.base_unit_id
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.deleted_at IS NULL ORDER BY p.name`;
}

export async function lowStock() {
  return prisma.$queryRaw<unknown[]>`
    SELECT p.id product_id, p.sku, p.name, u.name unit, b.qty_on_hand::text qty, p.reorder_level::text reorder_level,
      CASE WHEN b.qty_on_hand <= 0 THEN 'OUT' ELSE 'LOW' END status
    FROM products p JOIN inventory_balances b ON b.product_id = p.id JOIN units u ON u.id = p.base_unit_id
    WHERE p.deleted_at IS NULL AND p.is_active AND (b.qty_on_hand <= 0 OR b.qty_on_hand <= p.reorder_level)
    ORDER BY b.qty_on_hand ASC, p.name`;
}

export async function expiryReport(mode: 'near' | 'expired' | 'all', days?: number) {
  const inv = await getSetting('inventory');
  const today = bangkokToday();
  const limit = addDays(today, days ?? inv.nearExpiryDays);
  return prisma.$queryRaw<unknown[]>`
    SELECT l.id lot_id, l.lot_no, p.id product_id, p.sku, p.name, u.name unit, l.exp_date::text exp_date, l.qty_remaining::text qty,
      (l.exp_date - ${today}::date)::int days_left, ROUND(l.qty_remaining * b.average_cost, 2)::text value, l.status::text status
    FROM stock_lots l JOIN products p ON p.id = l.product_id JOIN units u ON u.id = p.base_unit_id
    JOIN inventory_balances b ON b.product_id = p.id
    WHERE l.qty_remaining > 0 AND l.exp_date IS NOT NULL
      AND (${mode} = 'all'
        OR (${mode} = 'expired' AND l.exp_date < ${today}::date)
        OR (${mode} = 'near' AND l.exp_date >= ${today}::date AND l.exp_date <= ${limit}::date))
    ORDER BY l.exp_date ASC`;
}

export async function movers(from: string, to: string, kind: 'fast' | 'slow', limit = 50) {
  const { start, end } = bangkokRange(from, to);
  const order = kind === 'fast' ? Prisma.sql`DESC` : Prisma.sql`ASC`;
  return prisma.$queryRaw<unknown[]>`
    SELECT p.id product_id, p.sku, p.name, u.name unit, b.qty_on_hand::text on_hand,
      COALESCE(SUM(si.base_qty) FILTER (WHERE s.status = 'COMPLETED'), 0)::text qty_sold,
      MAX(s.sold_at) last_sold_at
    FROM products p JOIN units u ON u.id = p.base_unit_id JOIN inventory_balances b ON b.product_id = p.id
    LEFT JOIN sale_items si ON si.product_id = p.id
    LEFT JOIN sales s ON s.id = si.sale_id AND s.sold_at >= ${start} AND s.sold_at < ${end}
    WHERE p.deleted_at IS NULL AND p.is_active
    GROUP BY p.id, p.sku, p.name, u.name, b.qty_on_hand
    ORDER BY COALESCE(SUM(si.base_qty) FILTER (WHERE s.status = 'COMPLETED'), 0) ${order}, p.name
    LIMIT ${limit}`;
}

export async function receivablesReport(onlyOverdue = false) {
  const today = bangkokToday();
  return prisma.$queryRaw<unknown[]>`
    SELECT r.id receivable_id, c.id customer_id, c.name customer, c.phone, s.sale_no, s.sold_at, r.due_date::text due_date,
      r.original_amount::text original_amount, r.balance::text balance, GREATEST(${today}::date - r.due_date, 0)::int days_overdue
    FROM receivables r JOIN customers c ON c.id = r.customer_id JOIN sales s ON s.id = r.sale_id
    WHERE r.status = 'OPEN' AND r.balance > 0 AND (${onlyOverdue} = false OR r.due_date < ${today}::date)
    ORDER BY r.due_date ASC`;
}

export async function expensesReport(from: string, to: string) {
  const rows = await prisma.$queryRaw<unknown[]>`
    SELECT ec.name category, COUNT(*)::int count, SUM(e.amount)::text amount
    FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id
    WHERE e.voided_at IS NULL AND e.paid_date >= ${from}::date AND e.paid_date <= ${to}::date
    GROUP BY ec.name ORDER BY SUM(e.amount) DESC`;
  const detail = await prisma.expense.findMany({
    where: { voidedAt: null, paidDate: { gte: new Date(from), lte: new Date(to) } },
    include: { category: true },
    orderBy: { paidDate: 'asc' },
  });
  return { byCategory: rows, detail };
}

export async function payablesReport() {
  return prisma.$queryRaw<unknown[]>`
    SELECT si.id invoice_id, sp.name supplier, si.invoice_no, gr.gr_no, si.invoice_date, si.due_date::text due_date,
      si.total_amount::text total, si.paid_amount::text paid, (si.total_amount - si.paid_amount)::text balance, si.status::text status
    FROM supplier_invoices si JOIN suppliers sp ON sp.id = si.supplier_id LEFT JOIN goods_receipts gr ON gr.id = si.goods_receipt_id
    WHERE si.status IN ('OPEN','PARTIAL') ORDER BY si.due_date ASC NULLS LAST`;
}

export async function dashboard(canSeeProfit: boolean) {
  const today = bangkokToday();
  const mStart = monthStart(today);
  const [todayP, monthP, payToday, items, lowRows, expNear, expired, chart, top, recent, outstanding] = await Promise.all([
    profitSummary(today, today, 'day'),
    profitSummary(mStart, today, 'month'),
    salesByPaymentMethod(today, today),
    (async () => {
      const { start, end } = bangkokRange(today, today);
      const r = await prisma.$queryRaw<{ qty: Prisma.Decimal }[]>`
        SELECT COALESCE(SUM(si.base_qty),0) qty FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.status = 'COMPLETED' AND s.sold_at >= ${start} AND s.sold_at < ${end}`;
      return dec(r[0]?.qty).toString();
    })(),
    lowStock() as Promise<{ status: string }[]>,
    expiryReport('near') as Promise<unknown[]>,
    expiryReport('expired') as Promise<unknown[]>,
    profitSummary(addDays(today, -29), today, 'day'),
    movers(addDays(today, -29), today, 'fast', 10),
    prisma.stockMovement.findMany({ orderBy: { createdAt: 'desc' }, take: 10, include: { product: { select: { name: true } } } }),
    prisma.receivable.aggregate({ where: { status: 'OPEN' }, _sum: { balance: true } }),
  ]);
  const strip = <T extends Record<string, unknown>>(o: T) => {
    if (canSeeProfit) return o;
    const c = { ...o } as Record<string, unknown>;
    for (const k of ['cogs', 'grossProfit', 'grossMarginPct', 'netProfit']) delete c[k];
    return c;
  };
  return {
    today: strip(todayP.totals),
    month: strip(monthP.totals),
    payments: payToday,
    itemsSoldToday: items,
    outstandingReceivables: money(dec(outstanding._sum.balance)).toFixed(2),
    lowStockCount: lowRows.filter((r) => r.status === 'LOW').length,
    outOfStockCount: lowRows.filter((r) => r.status === 'OUT').length,
    nearExpiryCount: expNear.length,
    expiredCount: expired.length,
    chart: chart.rows.map((r) => strip({ period: r.period, netSales: r.netSales, grossProfit: r.grossProfit })),
    topProducts: top,
    recentMovements: recent.map((m) => ({ id: m.id, product: m.product.name, type: m.type, qtyChange: m.qtyChange, createdAt: m.createdAt })),
    formula: PROFIT_FORMULA,
  };
}
