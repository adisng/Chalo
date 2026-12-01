import { db } from '../db'
import type { Membership } from '../supabase/workspace'
import type { WorkspaceSnapshot } from '../supabase/workspaceData'

type CacheRecord<T> = { key: string; value: T; cachedAt: string }

const membershipKey = (userId: string) => `chalo:workspace-membership:${userId}`
const snapshotKey = (userId: string, workspaceId: string) => `chalo:workspace-snapshot:${userId}:${workspaceId}`

export function isNetworkFailure(reason: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  return reason instanceof TypeError || (reason instanceof Error && /network|fetch|offline|connection/i.test(reason.message))
}

function cacheTable() {
  return db.table<CacheRecord<unknown>, string>('meta')
}

export async function cacheMembership(membership: Membership): Promise<void> {
  await cacheTable().put({ key: membershipKey(membership.user_id), value: membership, cachedAt: new Date().toISOString() })
}

export async function getCachedMembership(userId: string): Promise<Membership | null> {
  const record = await cacheTable().get(membershipKey(userId))
  const value = record?.value as Membership | undefined
  return value?.user_id === userId ? value : null
}

export async function cacheWorkspaceSnapshot(userId: string, workspaceId: string, snapshot: WorkspaceSnapshot): Promise<void> {
  await cacheTable().put({ key: snapshotKey(userId, workspaceId), value: snapshot, cachedAt: new Date().toISOString() })
}

export async function getCachedWorkspaceSnapshot(userId: string, workspaceId: string): Promise<WorkspaceSnapshot | null> {
  const record = await cacheTable().get(snapshotKey(userId, workspaceId))
  const value = record?.value as WorkspaceSnapshot | undefined
  if (!value || !Array.isArray(value.hostels) || !Array.isArray(value.plannedVisits)) return null
  return value
}
