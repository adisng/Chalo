import type { SupabaseClient } from '@supabase/supabase-js'
import { COUNSELOR_ID, db } from '../db'
import type { Membership } from '../supabase/workspace'
import {
  createWorkspaceHostel,
  loadWorkspaceSnapshot,
  recordWorkspaceVisit,
} from '../supabase/workspaceData'

export type DeviceMigrationSummary = {
  hostelsCreated: number
  hostelsSkipped: number
  logsMigrated: number
  logsSkipped: number
}

function normalizeOutcome(outcome: unknown): 'done' | 'partial' | 'skipped' | 'rescheduled' | 'swapped' {
  const value = String(outcome || '').toLowerCase()
  if (value.includes('partial')) return 'partial'
  if (value.includes('skip')) return 'skipped'
  if (value.includes('resched') || value.includes('moved')) return 'rescheduled'
  if (value.includes('swap') || value.includes('cover')) return 'swapped'
  return 'done'
}

export async function migrateDeviceDataToWorkspace(
  client: SupabaseClient,
  membership: Membership,
  options?: { volunteerId?: string }
): Promise<DeviceMigrationSummary> {
  const volunteerId =
    membership.role === 'supervisor'
      ? options?.volunteerId || membership.volunteer_id || undefined
      : membership.volunteer_id || undefined

  if (!volunteerId) {
    throw new Error('Link a volunteer profile before migrating device data.')
  }

  const [localHostels, localLogs, snapshot] = await Promise.all([
    db.hostels.where('counselorId').equals(COUNSELOR_ID).toArray(),
    db.visitLogs.where('counselorId').equals(COUNSELOR_ID).toArray(),
    loadWorkspaceSnapshot(client, membership),
  ])

  const activeLocalHostels = localHostels.filter((h) => !h.deletedAt && !h.archivedAt)
  const activeLocalLogs = localLogs.filter((l) => !l.deletedAt)

  const remoteHostelByCode = new Map<string, string>()
  for (const h of snapshot.hostels) {
    const code = String(h.code || '').trim().toUpperCase()
    if (code) remoteHostelByCode.set(code, String(h.id))
  }

  let hostelsCreated = 0
  let hostelsSkipped = 0
  const localToRemoteHostelId = new Map<string, string>()

  for (const h of activeLocalHostels) {
    const code = String(h.code || h.name || '').trim().toUpperCase()
    const existingId = code ? remoteHostelByCode.get(code) : undefined
    if (existingId) {
      localToRemoteHostelId.set(String(h.id), existingId)
      hostelsSkipped += 1
      continue
    }
    if (membership.role === 'supervisor' && code) {
      await createWorkspaceHostel(client, membership, {
        code,
        name: String(h.name || code),
        location: String(h.location || ''),
        totalSessions: Number(h.totalSessions || 64),
      })
      hostelsCreated += 1
    } else {
      hostelsSkipped += 1
    }
  }

  // Refresh snapshot if we created any hostels so we have their remote IDs
  const refreshed =
    hostelsCreated > 0 ? await loadWorkspaceSnapshot(client, membership) : snapshot
  for (const h of refreshed.hostels) {
    const code = String(h.code || '').trim().toUpperCase()
    if (code) remoteHostelByCode.set(code, String(h.id))
  }
  for (const h of activeLocalHostels) {
    const code = String(h.code || h.name || '').trim().toUpperCase()
    const remoteId = code ? remoteHostelByCode.get(code) : undefined
    if (remoteId) localToRemoteHostelId.set(String(h.id), remoteId)
  }

  const existingLogKeys = new Set(
    refreshed.visitLogs.map((l) => {
      const sessions = Array.isArray(l.sessions_taught) ? l.sessions_taught.join(',') : ''
      return `${l.volunteer_id}|${l.hostel_id}|${l.visit_date}|${sessions}`
    })
  )

  let logsMigrated = 0
  let logsSkipped = 0

  for (const log of activeLocalLogs) {
    const remoteHostelId = localToRemoteHostelId.get(String(log.hostelId))
    if (!remoteHostelId) {
      logsSkipped += 1
      continue
    }
    const sessions = Array.isArray(log.sessionsTaught) ? log.sessionsTaught.map(Number) : []
    const key = `${volunteerId}|${remoteHostelId}|${log.date}|${sessions.join(',')}`
    if (existingLogKeys.has(key)) {
      logsSkipped += 1
      continue
    }
    await recordWorkspaceVisit(client, membership, {
      hostelId: remoteHostelId,
      visitDate: String(log.date),
      sessionsTaught: sessions,
      outcome: normalizeOutcome(log.outcome),
      notes: String(log.notes || ''),
      volunteerId,
    })
    existingLogKeys.add(key)
    logsMigrated += 1
  }

  return { hostelsCreated, hostelsSkipped, logsMigrated, logsSkipped }
}
