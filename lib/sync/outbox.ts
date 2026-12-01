import type { SupabaseClient } from '@supabase/supabase-js'
import { COUNSELOR_ID, db } from '../db'
import type { Membership } from '../supabase/workspace'
import {
  assignHostel,
  createRosterVolunteer,
  createWorkspaceHostel,
  recordWorkspaceVisit,
  updateVolunteerProgress,
} from '../supabase/workspaceData'

export type OutboxEntityType =
  | 'visit_log_create'
  | 'visit_log_update'
  | 'assignment_create'
  | 'hostel_create'
  | 'volunteer_create'

export type OutboxStatus = 'pending' | 'failed' | 'conflict'

export type OutboxItem = {
  id: string
  workspaceId: string
  entityType: OutboxEntityType
  payload: Record<string, unknown>
  baseUpdatedAt?: string | null
  status: OutboxStatus
  attempts: number
  lastError?: string | null
  createdAt: string
  updatedAt: string
}

export type SyncHealth = {
  pendingCount: number
  failedCount: number
  conflictCount: number
  lastSyncedAt: string | null
}

export type WorkspaceVisitDraft = {
  workspaceId: string
  hostelId: string
  volunteerId: string
  visitDate: string
  sessionsTaught: number[]
  outcome: 'done' | 'partial' | 'skipped' | 'rescheduled' | 'swapped'
  notes?: string
  plannedVisitId?: string | null
}

const lastSyncMetaKey = (workspaceId: string) => `chalo:lastSyncedAt:${workspaceId}`

function nowIso(): string {
  return new Date().toISOString()
}

function outboxTable() {
  return db.table<OutboxItem, string>('syncOutbox')
}

function announceLocalChange() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('chalo:data-changed'))
}

export async function queueWorkspaceVisit(input: WorkspaceVisitDraft): Promise<OutboxItem> {
  const timestamp = nowIso()
  const id = crypto.randomUUID()
  const item: OutboxItem = {
    id,
    workspaceId: input.workspaceId,
    entityType: 'visit_log_create',
    payload: {
      hostelId: input.hostelId,
      volunteerId: input.volunteerId,
      visitDate: input.visitDate,
      sessionsTaught: input.sessionsTaught,
      outcome: input.outcome,
      notes: input.notes || '',
      plannedVisitId: input.plannedVisitId || null,
    },
    baseUpdatedAt: null,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const localLog = {
    id,
    counselorId: COUNSELOR_ID,
    workspaceId: input.workspaceId,
    volunteerId: input.volunteerId,
    date: input.visitDate,
    hostelId: input.hostelId,
    sessionsTaught: input.sessionsTaught,
    plannedVisitId: input.plannedVisitId || null,
    outcome: input.outcome,
    notes: input.notes || '',
    syncState: 'pending' as const,
    deletedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  const table = outboxTable()
  await db.transaction('rw', table, db.visitLogs, async () => {
    await table.add(item)
    await db.visitLogs.add(localLog)
  })
  announceLocalChange()
  return item
}

export async function getPendingWorkspaceVisits(workspaceId: string) {
  return (await db.visitLogs.toArray()).filter(
    (log) => log.workspaceId === workspaceId && log.syncState === 'pending' && !log.deletedAt
  )
}

export async function enqueueOutboxMutation(input: {
  workspaceId: string
  entityType: OutboxEntityType
  payload: Record<string, unknown>
  baseUpdatedAt?: string | null
}): Promise<OutboxItem> {
  const timestamp = nowIso()
  const item: OutboxItem = {
    id: crypto.randomUUID(),
    workspaceId: input.workspaceId,
    entityType: input.entityType,
    payload: input.payload,
    baseUpdatedAt: input.baseUpdatedAt ?? null,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  await outboxTable().add(item)
  return item
}

export async function listOutboxItems(workspaceId: string): Promise<OutboxItem[]> {
  return outboxTable()
    .where('workspaceId')
    .equals(workspaceId)
    .sortBy('createdAt')
}

export async function dismissOutboxItem(id: string): Promise<void> {
  const table = outboxTable()
  const item = await table.get(id)
  await db.transaction('rw', table, db.visitLogs, async () => {
    await table.delete(id)
    if (item?.entityType === 'visit_log_create') await db.visitLogs.delete(id)
  })
  announceLocalChange()
}

export async function getSyncHealth(workspaceId: string): Promise<SyncHealth> {
  const items = await listOutboxItems(workspaceId)
  const meta = await db.table<{ key: string; value: string }, string>('meta').get(lastSyncMetaKey(workspaceId))
  return {
    pendingCount: items.filter((i) => i.status === 'pending').length,
    failedCount: items.filter((i) => i.status === 'failed').length,
    conflictCount: items.filter((i) => i.status === 'conflict').length,
    lastSyncedAt: meta?.value ?? null,
  }
}

async function hasUpdateConflict(
  client: SupabaseClient,
  workspaceId: string,
  logId: string,
  baseUpdatedAt?: string | null
): Promise<boolean> {
  if (!baseUpdatedAt) return false
  const { data, error } = await client
    .from('visit_logs')
    .select('updated_at')
    .eq('workspace_id', workspaceId)
    .eq('id', logId)
    .maybeSingle()
  if (error) throw new Error(`Could not check the latest saved visit before syncing: ${error.message}`)
  if (!data?.updated_at) return true
  return new Date(String(data.updated_at)).getTime() > new Date(baseUpdatedAt).getTime()
}

async function executeOutboxItem(
  client: SupabaseClient,
  membership: Membership,
  item: OutboxItem
): Promise<void> {
  const p = item.payload
  switch (item.entityType) {
    case 'visit_log_create':
      await recordWorkspaceVisit(client, membership, { ...p, id: item.id } as Parameters<typeof recordWorkspaceVisit>[2])
      return
    case 'visit_log_update': {
      const logId = String(p.logId)
      const conflict = await hasUpdateConflict(client, membership.workspace_id, logId, item.baseUpdatedAt)
      if (conflict) {
        const err = new Error('Server record was updated more recently than this offline edit.')
        err.name = 'SyncConflictError'
        throw err
      }
      await updateVolunteerProgress(
        client,
        membership,
        logId,
        p.changes as Parameters<typeof updateVolunteerProgress>[3]
      )
      return
    }
    case 'assignment_create':
      await assignHostel(client, membership, { ...p, id: item.id } as Parameters<typeof assignHostel>[2])
      return
    case 'hostel_create':
      await createWorkspaceHostel(client, membership, { ...p, id: item.id } as Parameters<typeof createWorkspaceHostel>[2])
      return
    case 'volunteer_create':
      await createRosterVolunteer(client, membership, { ...p, id: item.id } as Parameters<typeof createRosterVolunteer>[2])
      return
  }
}

export async function flushOutbox(
  client: SupabaseClient,
  membership: Membership
): Promise<{ synced: number; failed: number; conflicts: number }> {
  const items = await listOutboxItems(membership.workspace_id)
  const actionable = items.filter((i) => i.status === 'pending' || i.status === 'failed')
  let synced = 0
  let failed = 0
  let conflicts = 0

  for (const item of actionable) {
    try {
      await executeOutboxItem(client, membership, item)
      const table = outboxTable()
      await db.transaction('rw', table, db.visitLogs, async () => {
        await table.delete(item.id)
        if (item.entityType === 'visit_log_create') await db.visitLogs.delete(item.id)
      })
      announceLocalChange()
      synced += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Sync failed'
      const isConflict = error instanceof Error && error.name === 'SyncConflictError'
      await outboxTable().update(item.id, {
        status: isConflict ? 'conflict' : 'failed',
        attempts: item.attempts + 1,
        lastError: message,
        updatedAt: nowIso(),
      })
      if (isConflict) conflicts += 1
      else failed += 1
    }
  }

  if (synced > 0 || actionable.length === 0) {
    await db
      .table<{ key: string; value: string }, string>('meta')
      .put({ key: lastSyncMetaKey(membership.workspace_id), value: nowIso() })
  }

  return { synced, failed, conflicts }
}
