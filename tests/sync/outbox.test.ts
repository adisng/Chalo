import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../lib/db'
import {
  dismissOutboxItem,
  enqueueOutboxMutation,
  flushOutbox,
  getSyncHealth,
  listOutboxItems,
} from '../../lib/sync/outbox'
import type { Membership } from '../../lib/supabase/workspace'

const WORKSPACE_ID = 'ws-test-1'
const membership: Membership = {
  id: 'membership-1',
  workspace_id: WORKSPACE_ID,
  user_id: 'user-1',
  role: 'worker',
  volunteer_id: 'vol-1',
}

describe('Dexie sync outbox', () => {
  beforeEach(async () => {
    await db.table('syncOutbox').clear()
    await db.table('meta').clear()
  })

  it('queues mutations and reports pending health', async () => {
    await enqueueOutboxMutation({
      workspaceId: WORKSPACE_ID,
      entityType: 'visit_log_create',
      payload: {
        hostelId: 'h-1',
        visitDate: '2026-12-01',
        sessionsTaught: [1, 2],
        outcome: 'done',
      },
    })

    const items = await listOutboxItems(WORKSPACE_ID)
    expect(items).toHaveLength(1)
    expect(items[0].status).toBe('pending')

    const health = await getSyncHealth(WORKSPACE_ID)
    expect(health.pendingCount).toBe(1)
    expect(health.failedCount).toBe(0)
    expect(health.conflictCount).toBe(0)
  })

  it('flushes queued mutations when Supabase succeeds', async () => {
    await enqueueOutboxMutation({
      workspaceId: WORKSPACE_ID,
      entityType: 'visit_log_create',
      payload: {
        hostelId: 'h-1',
        visitDate: '2026-12-01',
        sessionsTaught: [1],
        outcome: 'done',
      },
    })

    const insert = vi.fn().mockResolvedValue({ error: null })
    const fakeClient = {
      from: vi.fn(() => ({ insert })),
    } as unknown as Parameters<typeof flushOutbox>[0]

    const result = await flushOutbox(fakeClient, membership)
    expect(result).toEqual({ synced: 1, failed: 0, conflicts: 0 })
    expect(await listOutboxItems(WORKSPACE_ID)).toHaveLength(0)

    const health = await getSyncHealth(WORKSPACE_ID)
    expect(health.pendingCount).toBe(0)
    expect(health.lastSyncedAt).toBeTruthy()
  })

  it('marks conflicts when server updated_at is newer than baseUpdatedAt', async () => {
    const item = await enqueueOutboxMutation({
      workspaceId: WORKSPACE_ID,
      entityType: 'visit_log_update',
      baseUpdatedAt: '2026-12-01T10:00:00.000Z',
      payload: {
        logId: 'log-1',
        changes: { notes: 'offline edit' },
      },
    })

    const supervisorMembership: Membership = { ...membership, role: 'supervisor' }
    const fakeClient = {
      from: vi.fn(() => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { updated_at: '2026-12-01T11:00:00.000Z' },
                error: null,
              }),
            }),
          }),
        }),
      })),
    } as unknown as Parameters<typeof flushOutbox>[0]

    const result = await flushOutbox(fakeClient, supervisorMembership)
    expect(result).toEqual({ synced: 0, failed: 0, conflicts: 1 })

    const health = await getSyncHealth(WORKSPACE_ID)
    expect(health.conflictCount).toBe(1)

    await dismissOutboxItem(item.id)
    expect(await listOutboxItems(WORKSPACE_ID)).toHaveLength(0)
  })
})
