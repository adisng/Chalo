import type { Membership } from './workspace'
import { canManageWorkspace } from './workspace'
import type { WorkspaceSnapshot } from './workspaceData'

export function isAssignmentActiveOn(
  assignment: Record<string, unknown>,
  onDate: string
): boolean {
  const from = assignment.active_from ? String(assignment.active_from) : null
  const to = assignment.active_to ? String(assignment.active_to) : null
  if (from && onDate < from) return false
  if (to && onDate > to) return false
  return true
}

export function getAssignedHostelIds(
  assignments: Record<string, unknown>[],
  volunteerId: string | null,
  onDate?: string
): Set<string> {
  if (!volunteerId) return new Set()
  const ids = new Set<string>()
  for (const a of assignments) {
    if (String(a.volunteer_id) !== volunteerId) continue
    if (onDate && !isAssignmentActiveOn(a, onDate)) continue
    if (a.hostel_id) ids.add(String(a.hostel_id))
  }
  return ids
}

export function filterSnapshotForMember(
  snapshot: WorkspaceSnapshot,
  membership: Membership,
  onDate?: string
): WorkspaceSnapshot {
  if (canManageWorkspace(membership.role)) {
    return snapshot
  }

  const assignedHostels = getAssignedHostelIds(
    snapshot.assignments,
    membership.volunteer_id,
    onDate
  )

  return {
    volunteers: snapshot.volunteers.filter(
      (v) => String(v.id) === String(membership.volunteer_id)
    ),
    hostels: snapshot.hostels.filter((h) => assignedHostels.has(String(h.id))),
    assignments: snapshot.assignments.filter(
      (a) => String(a.volunteer_id) === String(membership.volunteer_id)
    ),
    plannedVisits: snapshot.plannedVisits.filter((pv) =>
      assignedHostels.has(String(pv.hostel_id))
    ),
    visitLogs: snapshot.visitLogs.filter((vl) =>
      assignedHostels.has(String(vl.hostel_id))
    ),
  }
}
