import { eq, inArray, notExists } from 'drizzle-orm'
import { db } from '../db/client'
import { bills, trackedBills } from '../db/schema'
import type { Bill } from '../../src/types'

export type BillEntity = typeof bills.$inferInsert

export interface BillPollUpdate {
  /** Left out when the status did not change: the column is NOT NULL, so null is never written. */
  status?: string
  hasNewData: boolean
  lastPolledAt: Date | null
}

export class BillsRepository {
  async upsert(entity: BillEntity): Promise<number> {
    const [row] = await db.insert(bills).values(entity).returning({ id: bills.id })
    return row.id
  }

  /**
   * Targeted update for the poller: only updates the mutable poll fields.
   * Leaves knessetNumber, title, sourceUrl, etc. untouched.
   */
  async update(id: number, patch: BillPollUpdate): Promise<void> {
    await db.update(bills).set(patch).where(eq(bills.id, id))
  }

  async getById(id: number, currentKnesset: number): Promise<Partial<Bill> | null> {
    const rows = await db.select().from(bills).where(eq(bills.id, id))
    const row = rows[0]
    if (!row) return null
    return this.toBill(row, currentKnesset)
  }

  async getAll(currentKnesset: number): Promise<Partial<Bill>[]> {
    const rows = await db.select().from(bills)
    return rows.map((r) => this.toBill(r, currentKnesset))
  }

  async getByIds(ids: number[], currentKnesset: number): Promise<Partial<Bill>[]> {
    if (ids.length === 0) return []
    const rows = await db.select().from(bills).where(inArray(bills.id, ids))
    return rows.map((r) => this.toBill(r, currentKnesset))
  }

  private toBill(row: typeof bills.$inferSelect, currentKnesset: number): Partial<Bill> {
    return {
      id: row.id,
      oknesset_id: row.oknessetId,
      number: row.number,
      title: row.title,
      status: row.status ?? '',
      committee: row.committee,
      sourceUrl: row.sourceUrl,
      documentUrl: row.documentUrl,
      knessetUrl: row.knessetUrl ?? undefined,
      hasNewData: row.hasNewData,
      lastPolledAt: row.lastPolledAt ? row.lastPolledAt.toISOString() : null,
      inactive: row.knessetNumber !== currentKnesset,
    }
  }

  /** Bills tracked by no user (orphans), with staleness ordering info. */
  async findUntracked(): Promise<{ id: number; lastPolledAt: Date | null }[]> {
    return db
      .select({ id: bills.id, lastPolledAt: bills.lastPolledAt })
      .from(bills)
      .where(notExists(db.select().from(trackedBills).where(eq(trackedBills.billId, bills.id))))
  }

  /** Deletes a bill and any tracking rows (FK-safe). */
  async deleteCascade(id: number): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.delete(trackedBills).where(eq(trackedBills.billId, id))
      await tx.delete(bills).where(eq(bills.id, id))
    })
  }
}
