import type { WorkspaceSnapshot } from '../supabase/workspaceData'

export type ReportFilter = {
  fromDate?: string
  toDate?: string
  volunteerId?: string
  hostelId?: string
}

export type OutcomeCounts = {
  total: number
  done: number
  coveredOrMoved: number
  partial: number
  skipped: number
  pendingPlanned: number
}

export type BreakdownRow = OutcomeCounts & {
  id: string
  label: string
}

export type CompletionReport = {
  totals: OutcomeCounts
  byVolunteer: BreakdownRow[]
  byHostel: BreakdownRow[]
}

function emptyCounts(): OutcomeCounts {
  return { total: 0, done: 0, coveredOrMoved: 0, partial: 0, skipped: 0, pendingPlanned: 0 }
}

function inDateRange(date: string, fromDate?: string, toDate?: string): boolean {
  if (fromDate && date < fromDate) return false
  if (toDate && date > toDate) return false
  return true
}

function addOutcome(counts: OutcomeCounts, outcome: string): void {
  counts.total += 1
  if (outcome === 'done') counts.done += 1
  else if (outcome === 'rescheduled' || outcome === 'swapped') counts.coveredOrMoved += 1
  else if (outcome === 'partial') counts.partial += 1
  else if (outcome === 'skipped') counts.skipped += 1
  else counts.pendingPlanned += 1
}

export function buildCompletionReport(
  snapshot: WorkspaceSnapshot,
  filter: ReportFilter = {}
): CompletionReport {
  const volunteerNames = new Map(
    snapshot.volunteers.map((v) => [String(v.id), String(v.display_name || v.id)])
  )
  const hostelNames = new Map(
    snapshot.hostels.map((h) => [String(h.id), `${h.code ? `${h.code} · ` : ''}${h.name || h.id}`])
  )

  const totals = emptyCounts()
  const byVolunteerMap = new Map<string, BreakdownRow>()
  const byHostelMap = new Map<string, BreakdownRow>()

  const getVolRow = (id: string) => {
    let row = byVolunteerMap.get(id)
    if (!row) {
      row = { id, label: volunteerNames.get(id) || id, ...emptyCounts() }
      byVolunteerMap.set(id, row)
    }
    return row
  }

  const getHostelRow = (id: string) => {
    let row = byHostelMap.get(id)
    if (!row) {
      row = { id, label: hostelNames.get(id) || id, ...emptyCounts() }
      byHostelMap.set(id, row)
    }
    return row
  }

  const loggedPlannedIds = new Set<string>()

  for (const log of snapshot.visitLogs) {
    const date = String(log.visit_date || '')
    const volunteerId = String(log.volunteer_id || '')
    const hostelId = String(log.hostel_id || '')
    if (!inDateRange(date, filter.fromDate, filter.toDate)) continue
    if (filter.volunteerId && volunteerId !== filter.volunteerId) continue
    if (filter.hostelId && hostelId !== filter.hostelId) continue

    if (log.planned_visit_id) loggedPlannedIds.add(String(log.planned_visit_id))

    const outcome = String(log.outcome || 'done')
    addOutcome(totals, outcome)
    if (volunteerId) addOutcome(getVolRow(volunteerId), outcome)
    if (hostelId) addOutcome(getHostelRow(hostelId), outcome)
  }

  for (const pv of snapshot.plannedVisits) {
    if (loggedPlannedIds.has(String(pv.id))) continue
    const date = String(pv.visit_date || '')
    const volunteerId = String(pv.volunteer_id || '')
    const hostelId = String(pv.hostel_id || '')
    if (!inDateRange(date, filter.fromDate, filter.toDate)) continue
    if (filter.volunteerId && volunteerId !== filter.volunteerId) continue
    if (filter.hostelId && hostelId !== filter.hostelId) continue

    addOutcome(totals, 'planned')
    if (volunteerId) addOutcome(getVolRow(volunteerId), 'planned')
    if (hostelId) addOutcome(getHostelRow(hostelId), 'planned')
  }

  return {
    totals,
    byVolunteer: [...byVolunteerMap.values()].sort((a, b) => a.label.localeCompare(b.label)),
    byHostel: [...byHostelMap.values()].sort((a, b) => a.label.localeCompare(b.label)),
  }
}
