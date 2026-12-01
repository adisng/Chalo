import type { WorkspaceSnapshot } from '../supabase/workspaceData'

export type AssignmentHistoryEntry = {
  id: string
  volunteerName: string
  hostelLabel: string
  activeFrom: string | null
  activeTo: string | null
  createdAt: string
  isActive: boolean
}

export type ChangeHistoryEntry = {
  id: string
  kind: 'visit_log' | 'assignment'
  summary: string
  actorId: string | null
  timestamp: string
}

export function buildAssignmentHistory(
  snapshot: WorkspaceSnapshot,
  todayIso: string = new Date().toISOString().slice(0, 10)
): AssignmentHistoryEntry[] {
  const volunteerNames = new Map(
    snapshot.volunteers.map((v) => [String(v.id), String(v.display_name || v.id)])
  )
  const hostelNames = new Map(
    snapshot.hostels.map((h) => [String(h.id), `${h.code ? `${h.code} · ` : ''}${h.name || h.id}`])
  )

  return snapshot.assignments
    .map((a) => {
      const activeFrom = a.active_from ? String(a.active_from) : null
      const activeTo = a.active_to ? String(a.active_to) : null
      const isActive =
        (!activeFrom || todayIso >= activeFrom) && (!activeTo || todayIso <= activeTo)
      return {
        id: String(a.id),
        volunteerName: volunteerNames.get(String(a.volunteer_id)) || String(a.volunteer_id),
        hostelLabel: hostelNames.get(String(a.hostel_id)) || String(a.hostel_id),
        activeFrom,
        activeTo,
        createdAt: String(a.created_at || ''),
        isActive,
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export function buildChangeHistory(snapshot: WorkspaceSnapshot): ChangeHistoryEntry[] {
  const volunteerNames = new Map(
    snapshot.volunteers.map((v) => [String(v.id), String(v.display_name || v.id)])
  )
  const hostelNames = new Map(
    snapshot.hostels.map((h) => [String(h.id), `${h.code ? `${h.code} · ` : ''}${h.name || h.id}`])
  )

  const entries: ChangeHistoryEntry[] = []

  for (const log of snapshot.visitLogs) {
    const vol = volunteerNames.get(String(log.volunteer_id)) || String(log.volunteer_id)
    const hostel = hostelNames.get(String(log.hostel_id)) || String(log.hostel_id)
    const timestamp = String(log.updated_at || log.created_at || log.visit_date || '')
    entries.push({
      id: `log-${log.id}`,
      kind: 'visit_log',
      summary: `${vol} · ${hostel} (${log.visit_date}) — ${log.outcome}`,
      actorId: log.edited_by ? String(log.edited_by) : null,
      timestamp,
    })
  }

  for (const a of snapshot.assignments) {
    const vol = volunteerNames.get(String(a.volunteer_id)) || String(a.volunteer_id)
    const hostel = hostelNames.get(String(a.hostel_id)) || String(a.hostel_id)
    entries.push({
      id: `assign-${a.id}`,
      kind: 'assignment',
      summary: `Assigned ${vol} to ${hostel}`,
      actorId: a.assigned_by ? String(a.assigned_by) : null,
      timestamp: String(a.created_at || a.active_from || ''),
    })
  }

  return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp))
}
