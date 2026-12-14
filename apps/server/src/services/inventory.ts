import { MovementType, Prisma } from '@prisma/client';
import { D, Dec, dec, money, qty as roundQty, unitCost as roundCost, weightedAverageCost } from '@grocery-pos/shared';
import { Tx } from '../db';
import { conflict } from '../lib/errors';
import { bangkokToday, dateOnly } from '../lib/dates';

/**
 * StockLedger — จุดเดียวที่อนุญาตให้เปลี่ยนสต็อก
 * - ล็อกแถว inventory_balances ด้วย SELECT ... FOR UPDATE (เรียงตาม product_id เพื่อกัน deadlock)
 * - ทุกการเปลี่ยนแปลงสร้าง stock_movements เสมอ
 * - ต้นทุนเฉลี่ย (average_cost) เปลี่ยนเฉพาะตอน "รับเข้า" (รับสินค้า/คืนสินค้า/ยกเลิกบิล/ปรับเพิ่ม)
 * - การตัดออกใช้ต้นทุนเฉลี่ย ณ ขณะนั้น ซึ่งไม่ทำให้ค่าเฉลี่ยเปลี่ยน
 */

interface Bal {
  qty: Dec;
  avg: Dec;
}

export interface MovementRef {
  type: MovementType;
  refType?: string | null;
  refId?: string | null;
  reason?: string | null;
}

export interface Allocation {
  lotId: string;
  baseQty: Dec;
  lotUnitCost: Dec;
}

export class InsufficientStockError extends Error {}

export class StockLedger {
  private balances = new Map<string, Bal>();

  private constructor(
    private tx: Tx,
    private userId: string | null,
  ) {}

  /** สร้าง ledger พร้อมล็อกยอดคงเหลือของสินค้าที่เกี่ยวข้องทั้งหมด */
  static async lock(tx: Tx, productIds: string[], userId: string | null): Promise<StockLedger> {
    const ids = [...new Set(productIds)].sort();
    const ledger = new StockLedger(tx, userId);
    if (ids.length === 0) return ledger;
    await tx.$executeRaw`
      INSERT INTO inventory_balances (product_id, qty_on_hand, average_cost, updated_at)
      SELECT unnest(${ids}::uuid[]), 0, 0, now()
      ON CONFLICT (product_id) DO NOTHING`;
    const rows = await tx.$queryRaw<{ product_id: string; qty_on_hand: Prisma.Decimal; average_cost: Prisma.Decimal }[]>`
      SELECT product_id, qty_on_hand, average_cost FROM inventory_balances
      WHERE product_id = ANY(${ids}::uuid[]) ORDER BY product_id FOR UPDATE`;
    for (const r of rows) ledger.balances.set(r.product_id, { qty: dec(r.qty_on_hand), avg: dec(r.average_cost) });
    return ledger;
  }

  balance(productId: string): Bal {
    const b = this.balances.get(productId);
    if (!b) throw new Error(`balance of ${productId} not locked`);
    return b;
  }

  private async saveBalance(productId: string) {
    const b = this.balance(productId);
    await this.tx.inventoryBalance.update({
      where: { productId },
      data: { qtyOnHand: b.qty.toFixed(4), averageCost: b.avg.toFixed(6) },
    });
  }

  private async movement(productId: string, lotId: string | null, qtyChange: Dec, cost: Dec, ref: MovementRef) {
    const b = this.balance(productId);
    await this.tx.stockMovement.create({
      data: {
        productId,
        lotId,
        type: ref.type,
        qtyChange: qtyChange.toFixed(4),
        unitCost: roundCost(cost).toFixed(6),
        qtyAfter: b.qty.toFixed(4),
        avgCostAfter: b.avg.toFixed(6),
        refType: ref.refType ?? null,
        refId: ref.refId ?? null,
        reason: ref.reason ?? null,
        userId: this.userId,
      },
    });
  }

  /** รับสินค้าเข้าเป็นล็อตใหม่ และคำนวณต้นทุนถัวเฉลี่ยใหม่ */
  async receive(
    p: {
      productId: string;
      baseQty: Dec;
      unitCost: Dec;
      lotNo?: string | null;
      mfgDate?: string | null;
      expDate?: string | null;
      sourceType: string;
      goodsReceiptItemId?: string | null;
    },
    ref: MovementRef,
  ) {
    const q = roundQty(p.baseQty);
    if (q.lte(0)) throw conflict('จำนวนรับเข้าต้องมากกว่า 0', 'INVALID_QTY');
    const b = this.balance(p.productId);
    b.avg = weightedAverageCost(b.qty, b.avg, q, p.unitCost);
    b.qty = b.qty.plus(q);
    const lot = await this.tx.stockLot.create({
      data: {
        productId: p.productId,
        lotNo: p.lotNo || `${p.sourceType}-${Date.now().toString(36).toUpperCase()}`,
        mfgDate: p.mfgDate ? dateOnly(p.mfgDate) : null,
        expDate: p.expDate ? dateOnly(p.expDate) : null,
        qtyReceived: q.toFixed(4),
        qtyRemaining: q.toFixed(4),
        unitCost: roundCost(p.unitCost).toFixed(6),
        sourceType: p.sourceType,
        goodsReceiptItemId: p.goodsReceiptItemId ?? null,
      },
    });
    await this.saveBalance(p.productId);
    await this.movement(p.productId, lot.id, q, p.unitCost, ref);
    return lot;
  }

  /**
   * ตัดสต็อกแบบ FEFO (หมดอายุก่อน ออกก่อน) หรือจากล็อตที่ระบุ
   * คืนค่า: ล็อตที่ถูกตัด และต้นทุนต่อหน่วย (ต้นทุนเฉลี่ย ณ ขณะตัด)
   */
  async deduct(
    p: {
      productId: string;
      baseQty: Dec;
      lotId?: string | null;
      /** BLOCK = ห้ามตัดล็อตที่หมดอายุ, ALLOW = ตัดได้ (เช่น ตัดของหมดอายุทิ้ง) */
      expiredPolicy: 'BLOCK' | 'ALLOW';
      productName?: string;
    },
    ref: MovementRef,
  ): Promise<{ allocations: Allocation[]; unitCost: Dec; usedExpired: boolean }> {
    const need = roundQty(p.baseQty);
    if (need.lte(0)) throw conflict('จำนวนต้องมากกว่า 0', 'INVALID_QTY');
    const b = this.balance(p.productId);
    const cost = b.avg;
    const today = bangkokToday();

    const lots = p.lotId
      ? await this.tx.$queryRaw<{ id: string; qty_remaining: Prisma.Decimal; unit_cost: Prisma.Decimal; exp_date: Date | null }[]>`
          SELECT id, qty_remaining, unit_cost, exp_date FROM stock_lots
          WHERE id = ${p.lotId}::uuid AND product_id = ${p.productId}::uuid AND qty_remaining > 0
          FOR UPDATE`
      : await this.tx.$queryRaw<{ id: string; qty_remaining: Prisma.Decimal; unit_cost: Prisma.Decimal; exp_date: Date | null }[]>`
          SELECT id, qty_remaining, unit_cost, exp_date FROM stock_lots
          WHERE product_id = ${p.productId}::uuid AND status = 'ACTIVE' AND qty_remaining > 0
          ORDER BY exp_date ASC NULLS LAST, received_at ASC, id ASC
          FOR UPDATE`;

    const isExpired = (d: Date | null) => !!d && d.toISOString().slice(0, 10) < today;
    const usable = p.expiredPolicy === 'BLOCK' ? lots.filter((l) => !isExpired(l.exp_date)) : lots;
    const available = usable.reduce((a, l) => a.plus(dec(l.qty_remaining)), new D(0));
    const name = p.productName ? `"${p.productName}" ` : '';
    if (available.lt(need)) {
      const expiredQty = lots.filter((l) => isExpired(l.exp_date)).reduce((a, l) => a.plus(dec(l.qty_remaining)), new D(0));
      if (p.expiredPolicy === 'BLOCK' && expiredQty.gt(0) && available.plus(expiredQty).gte(need)) {
        throw conflict(`สินค้า ${name}ส่วนที่เหลือหมดอายุแล้ว ไม่อนุญาตให้ขาย`, 'EXPIRED_STOCK', { productId: p.productId });
      }
      throw conflict(`สินค้า ${name}มีสต็อกไม่พอ (คงเหลือ ${available.toString()})`, 'INSUFFICIENT_STOCK', {
        productId: p.productId,
        available: available.toString(),
      });
    }

    let remaining = need;
    const allocations: Allocation[] = [];
    let usedExpired = false;
    for (const lot of usable) {
      if (remaining.lte(0)) break;
      const take = D.min(remaining, dec(lot.qty_remaining));
      const left = dec(lot.qty_remaining).minus(take);
      await this.tx.stockLot.update({
        where: { id: lot.id },
        data: { qtyRemaining: left.toFixed(4), status: left.isZero() ? 'DEPLETED' : undefined },
      });
      if (isExpired(lot.exp_date)) usedExpired = true;
      remaining = remaining.minus(take);
      b.qty = b.qty.minus(take);
      allocations.push({ lotId: lot.id, baseQty: take, lotUnitCost: dec(lot.unit_cost) });
      await this.movement(p.productId, lot.id, take.neg(), cost, ref);
    }
    if (b.qty.lt(0)) throw conflict('สต็อกติดลบ', 'INSUFFICIENT_STOCK');
    if (b.qty.isZero()) {
      // ต้นทุนเฉลี่ยคงไว้เป็นค่าอ้างอิง (ไม่รีเซ็ตเป็น 0) เพื่อให้การรับคืน/ยกเลิกยังคำนวณได้ถูก
    }
    await this.saveBalance(p.productId);
    return { allocations, unitCost: cost, usedExpired };
  }

  /** คืนสินค้ากลับเข้าล็อตเดิม (ยกเลิกบิล/รับคืน) ที่ต้นทุนเดิมของรายการขาย แล้วคำนวณต้นทุนเฉลี่ยใหม่ */
  async restoreToLot(p: { productId: string; lotId: string; baseQty: Dec; unitCost: Dec }, ref: MovementRef) {
    const q = roundQty(p.baseQty);
    if (q.lte(0)) return;
    const b = this.balance(p.productId);
    const locked = await this.tx.$queryRaw<{ qty_remaining: Prisma.Decimal; qty_received: Prisma.Decimal }[]>`
      SELECT qty_remaining, qty_received FROM stock_lots WHERE id = ${p.lotId}::uuid FOR UPDATE`;
    if (!locked.length) throw conflict('ไม่พบล็อตสินค้าเดิม', 'LOT_NOT_FOUND');
    const newRemaining = dec(locked[0].qty_remaining).plus(q);
    await this.tx.stockLot.update({
      where: { id: p.lotId },
      data: { qtyRemaining: newRemaining.toFixed(4), status: 'ACTIVE' },
    });
    b.avg = weightedAverageCost(b.qty, b.avg, q, p.unitCost);
    b.qty = b.qty.plus(q);
    await this.saveBalance(p.productId);
    await this.movement(p.productId, p.lotId, q, p.unitCost, ref);
  }

  /** บันทึกการเคลื่อนไหวที่ไม่กระทบยอด (เช่น รับคืนของเสียแล้วตัดทิ้งทันที) เพื่อให้ตรวจย้อนหลังได้ */
  async recordPassThrough(productId: string, baseQty: Dec, unitCost: Dec, inRef: MovementRef, outRef: MovementRef) {
    const b = this.balance(productId);
    b.qty = b.qty.plus(baseQty);
    await this.movement(productId, null, baseQty, unitCost, inRef);
    b.qty = b.qty.minus(baseQty);
    await this.movement(productId, null, baseQty.neg(), unitCost, outRef);
  }
}

export function lineCost(baseQty: Dec, unitCost: Dec): Dec {
  return money(baseQty.times(unitCost));
}
