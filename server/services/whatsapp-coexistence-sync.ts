import { createHash } from 'node:crypto'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { useDb } from '../db'
import { whatsappConnections, whatsappCoexistenceEvents } from '../db/schema'
import { normalizeSync } from './whatsapp-sync-normalize'
import type { WhatsAppRoute } from './whatsapp-routing'

export async function enqueueSync(route: WhatsAppRoute, field: string, value: unknown) {
  const db = useDb()
  const [row] = await db.select({ status: whatsappConnections.onboardingStatus, enabled: whatsappConnections.enabled })
    .from(whatsappConnections).where(and(eq(whatsappConnections.wabaId, route.wabaId), eq(whatsappConnections.phoneNumberId, route.phoneNumberId))).limit(1)
  if (!row?.status || !['verified', 'connected'].includes(row.status)) return
  const normalized = normalizeSync(field, value)
  // Keep only the normalized data; chunks are bounded for set-based SQL processing.
  const chunks = []
  for (let i = 0; i < normalized.items.length; i += 100) chunks.push(normalized.items.slice(i, i + 100))
  if (!chunks.length) chunks.push([])
  const base = createHash('sha256').update(JSON.stringify([route, field, value])).digest('hex')
  const rows = chunks.map((items, i) => ({
    eventKey: createHash('sha256').update(base + ':' + i).digest('hex'),
    ...route, field, payload: { items, progress: i === chunks.length - 1 ? normalized.progress : null, declined: normalized.declined, skipped: i === 0 ? normalized.skipped : 0 },
  }))
  // Persist every chunk before acknowledgement, even when the immediate worker fails.
  for (let i = 0; i < rows.length; i += 20) await db.insert(whatsappCoexistenceEvents).values(rows.slice(i, i + 20)).onConflictDoNothing({ target: whatsappCoexistenceEvents.eventKey })
}

export async function drainSync(limit = 10) {
  const db = useDb()
  const rows = await db.select().from(whatsappCoexistenceEvents).where(isNull(whatsappCoexistenceEvents.processedAt)).orderBy(asc(whatsappCoexistenceEvents.id)).limit(limit)
  for (const row of rows) {
    const payload = row.payload as ReturnType<typeof normalizeSync>
    const source = row.field === 'history' ? 'history' : row.field === 'smb_message_echoes' ? 'phone' : 'live'
    // One atomic statement upserts contacts, imports messages and marks the chunk complete.
    // On conflict existing customer names, orders and message contents are preserved.
    await db.execute(sql`
      WITH input AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(payload.items)}::jsonb)
          AS j(phone text, name text, id text, role text, content text, timestamp text)
      ), contact_rows AS (
        INSERT INTO customers (wa_id,name)
        SELECT phone, max(name) FROM input GROUP BY phone
        ON CONFLICT (wa_id) DO UPDATE SET name = coalesce(customers.name, excluded.name)
        RETURNING id, wa_id
      ), imported AS (
        INSERT INTO messages (customer_id, role, content, wa_message_id, waba_id, phone_number_id, source, created_at)
        SELECT c.id, i.role, i.content, i.id, ${row.wabaId}, ${row.phoneNumberId}, ${source}, i.timestamp::timestamptz AT TIME ZONE 'UTC'
        FROM input i JOIN contact_rows c ON c.wa_id=i.phone WHERE i.id IS NOT NULL
        ON CONFLICT (wa_message_id) DO NOTHING
      ), updated AS (
        UPDATE whatsapp_connections SET
          contacts_sync_status = CASE WHEN ${row.field} = 'smb_app_state_sync' THEN 'received' ELSE contacts_sync_status END,
          history_sync_status = CASE WHEN ${row.field} = 'history' AND ${payload.declined} THEN 'declined'
            WHEN ${row.field} = 'history' AND history_sync_status IS DISTINCT FROM 'declined' THEN 'received' ELSE history_sync_status END,
          sync_progress = CASE WHEN ${payload.progress}::integer IS NULL THEN sync_progress ELSE greatest(coalesce(sync_progress,0), ${payload.progress}::integer) END
        WHERE waba_id = ${row.wabaId} AND phone_number_id = ${row.phoneNumberId} AND onboarding_status IS DISTINCT FROM 'disconnected'
      )
      UPDATE whatsapp_coexistence_events SET processed_at=now(), payload=NULL WHERE id=${row.id} AND processed_at IS NULL
    `)
  }
  return { processed: rows.length, pending: (await db.select({ count: sql<number>`count(*)::integer` }).from(whatsappCoexistenceEvents).where(isNull(whatsappCoexistenceEvents.processedAt)))[0]?.count ?? 0 }
}

export async function disconnectWaba(wabaId: string) {
  if (!/^\d{5,30}$/.test(wabaId)) return
  await useDb().update(whatsappConnections).set({ enabled: false, onboardingStatus: 'disconnected' })
    .where(and(eq(whatsappConnections.wabaId, wabaId), eq(whatsappConnections.coexistence, true), sql`${whatsappConnections.onboardingStatus} IS NOT NULL`))
}
