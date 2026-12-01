import { describe, expect, it } from 'vitest'
import { buildCompletionReport } from '../../lib/reports/completionReport'
import { buildAssignmentHistory, buildChangeHistory } from '../../lib/reports/history'
import { getVisitAlerts } from '../../lib/reports/alerts'
import type { WorkspaceSnapshot } from '../../lib/supabase/workspaceData'

const snapshot: WorkspaceSnapshot = {
  volunteers: [
    { id: 'v1', display_name: 'Aditya' },
    { id: 'v2', display_name: 'Tansi' },
  ],
  hostels: [
    { id: 'h1', code: 'H1', name: 'Hostel 1' },
    { id: 'h2', code: 'H2', name: 'Hostel 2' },
  ],
  assignments: [
    {
      id: 'a1',
      volunteer_id: 'v1',
      hostel_id: 'h1',
      active_from: '2026-11-01',
      active_to: null,
      created_at: '2026-11-01T09:00:00Z',
    },
  ],
  plannedVisits: [
    { id: 'pv1', volunteer_id: 'v1', hostel_id: 'h1', visit_date: '2026-12-01' },
    { id: 'pv2', volunteer_id: 'v2', hostel_id: 'h2', visit_date: '2026-12-02' },
  ],
  visitLogs: [
    {
      id: 'vl1',
      volunteer_id: 'v1',
      hostel_id: 'h1',
      visit_date: '2026-12-01',
      planned_visit_id: 'pv1',
      outcome: 'done',
      edited_by: 'u1',
      updated_at: '2026-12-01T12:00:00Z',
    },
    {
      id: 'vl2',
      volunteer_id: 'v2',
      hostel_id: 'h2',
      visit_date: '2026-12-03',
      planned_visit_id: null,
      outcome: 'rescheduled',
      edited_by: 'u2',
      updated_at: '2026-12-03T12:00:00Z',
    },
  ],
}

describe('Completion & exception reports', () => {
  it('aggregates done, covered/moved, and pending planned visits', () => {
    const report = buildCompletionReport(snapshot)
    expect(report.totals).toEqual({
      total: 3,
      done: 1,
      coveredOrMoved: 1,
      partial: 0,
      skipped: 0,
      pendingPlanned: 1,
    })
    expect(report.byVolunteer).toHaveLength(2)
    expect(report.byHostel).toHaveLength(2)
  })

  it('filters by date range and volunteer', () => {
    const report = buildCompletionReport(snapshot, {
      fromDate: '2026-12-01',
      toDate: '2026-12-01',
      volunteerId: 'v1',
    })
    expect(report.totals.total).toBe(1)
    expect(report.totals.done).toBe(1)
  })
})

describe('Assignment & change history', () => {
  it('builds assignment history with active status', () => {
    const history = buildAssignmentHistory(snapshot, '2026-12-01')
    expect(history).toHaveLength(1)
    expect(history[0].volunteerName).toBe('Aditya')
    expect(history[0].isActive).toBe(true)
  })

  it('builds chronological change history newest first', () => {
    const changes = buildChangeHistory(snapshot)
    expect(changes).toHaveLength(3)
    expect(changes[0].id).toBe('log-vl2')
  })
})

describe('Overdue & upcoming visit alerts', () => {
  it('flags unlogged past planned visits as overdue and future ones as upcoming', () => {
    const alerts = getVisitAlerts(snapshot, '2026-12-03')
    expect(alerts.overdue).toHaveLength(1)
    expect(alerts.overdue[0].plannedVisitId).toBe('pv2')
    expect(alerts.upcoming).toHaveLength(0)
  })
})
