import type { WorkspaceSnapshot } from '../supabase/workspaceData'

export type VisitAlert = {
  plannedVisitId: string
  volunteerId: string
  volunteerName: string
  hostelId: string
  hostelLabel: string
  visitDate: string
  status: 'overdue' | 'upcoming'
}

export function getVisitAlerts(
  snapshot: WorkspaceSnapshot,
  todayIso: string = new Date().toISOString().slice(0, 10)
): { overdue: VisitAlert[]; upcoming: VisitAlert[] } {
  const volunteerNames = new Map(
    snapshot.volunteers.map((v) => [String(v.id), String(v.display_name || v.id)])
  )
  const hostelNames = new Map(
    snapshot.hostels.map((h) => [String(h.id), `${h.code ? `${h.code} · ` : ''}${h.name || h.id}`])
  )

  const loggedPlannedIds = new Set(
    snapshot.visitLogs
      .map((l) => (l.planned_visit_id ? String(l.planned_visit_id) : null))
      .filter((id): id is string => Boolean(id))
  )

  const overdue: VisitAlert[] = []
  const upcoming: VisitAlert[] = []

  for (const pv of snapshot.plannedVisits) {
    const id = String(pv.id)
    if (loggedPlannedIds.has(id)) continue

    const visitDate = String(pv.visit_date || '')
    if (!visitDate) continue

    const volunteerId = String(pv.volunteer_id || '')
    const hostelId = String(pv.hostel_id || '')
    const alert: VisitAlert = {
      plannedVisitId: id,
      volunteerId,
      volunteerName: volunteerNames.get(volunteerId) || volunteerId,
      hostelId,
      hostelLabel: hostelNames.get(hostelId) || hostelId,
      visitDate,
      status: visitDate < todayIso ? 'overdue' : 'upcoming',
    }

    if (alert.status === 'overdue') overdue.push(alert)
    else upcoming.push(alert)
  }

  overdue.sort((a, b) => a.visitDate.localeCompare(b.visitDate))
  upcoming.sort((a, b) => a.visitDate.localeCompare(b.visitDate))

  return { overdue, upcoming }
}
