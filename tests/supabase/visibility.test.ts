import { describe, expect, it } from 'vitest'
import { filterSnapshotForMember } from '../../lib/supabase/visibility'
import type { Membership } from '../../lib/supabase/workspace'
import type { WorkspaceSnapshot } from '../../lib/supabase/workspaceData'

const snapshot: WorkspaceSnapshot = {
  volunteers: [
    { id: 'v-aditya', display_name: 'Aditya' },
    { id: 'v-tansi', display_name: 'Tansi' },
  ],
  hostels: [
    { id: 'h-1', code: 'H1', name: 'Hostel 1' },
    { id: 'h-2', code: 'H2', name: 'Hostel 2' },
  ],
  assignments: [
    { id: 'a-1', volunteer_id: 'v-aditya', hostel_id: 'h-1', active_from: '2026-11-01', active_to: null },
    { id: 'a-2', volunteer_id: 'v-tansi', hostel_id: 'h-2', active_from: '2026-11-01', active_to: null },
  ],
  plannedVisits: [
    { id: 'pv-1', hostel_id: 'h-1', volunteer_id: 'v-aditya', visit_date: '2026-12-01' },
    { id: 'pv-2', hostel_id: 'h-2', volunteer_id: 'v-tansi', visit_date: '2026-12-01' },
  ],
  visitLogs: [
    { id: 'vl-1', hostel_id: 'h-1', volunteer_id: 'v-aditya', visit_date: '2026-12-01' },
    { id: 'vl-2', hostel_id: 'h-2', volunteer_id: 'v-tansi', visit_date: '2026-12-01' },
  ],
}

describe('Role-based workspace visibility', () => {
  it('allows supervisor (Vichitra ma’am) to see all volunteers, hostels, and logs', () => {
    const supervisor: Membership = {
      id: 'm-sup',
      workspace_id: 'ws-1',
      user_id: 'u-sup',
      role: 'supervisor',
      volunteer_id: 'v-sup',
    }
    const visible = filterSnapshotForMember(snapshot, supervisor)
    expect(visible.volunteers).toHaveLength(2)
    expect(visible.hostels).toHaveLength(2)
    expect(visible.visitLogs).toHaveLength(2)
  })

  it('limits worker visibility to their assigned hostels and own volunteer record', () => {
    const worker: Membership = {
      id: 'm-worker',
      workspace_id: 'ws-1',
      user_id: 'u-aditya',
      role: 'worker',
      volunteer_id: 'v-aditya',
    }
    const visible = filterSnapshotForMember(snapshot, worker, '2026-12-01')
    expect(visible.volunteers.map((v) => v.id)).toEqual(['v-aditya'])
    expect(visible.hostels.map((h) => h.id)).toEqual(['h-1'])
    expect(visible.plannedVisits.map((p) => p.id)).toEqual(['pv-1'])
    expect(visible.visitLogs.map((l) => l.id)).toEqual(['vl-1'])
  })
})
