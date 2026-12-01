import type { SupabaseClient } from '@supabase/supabase-js'
import type { Membership } from './workspace'
import { canManageWorkspace } from './workspace'

export type WorkspaceSnapshot = {
  volunteers: Record<string, unknown>[]
  hostels: Record<string, unknown>[]
  assignments: Record<string, unknown>[]
  plannedVisits: Record<string, unknown>[]
  visitLogs: Record<string, unknown>[]
}

async function checked<T>(request: PromiseLike<{data:T|null,error:{message:string}|null}>): Promise<T> {
  const {data,error}=await request
  if(error)throw new Error(error.message)
  return (data||[]) as T
}

export async function loadWorkspaceSnapshot(client:SupabaseClient,membership:Membership):Promise<WorkspaceSnapshot> {
  const scope=(table:string)=>client.from(table).select('*').eq('workspace_id',membership.workspace_id)
  const [volunteers,hostels,assignments,plannedVisits,visitLogs]=await Promise.all([
    checked<Record<string,unknown>[]>(scope('volunteers')),
    checked<Record<string,unknown>[]>(scope('hostels')),
    checked<Record<string,unknown>[]>(scope('assignments')),
    checked<Record<string,unknown>[]>(scope('planned_visits')),
    checked<Record<string,unknown>[]>(scope('visit_logs').is('deleted_at',null)),
  ])
  return {volunteers,hostels,assignments,plannedVisits,visitLogs}
}

export async function createRosterVolunteer(client:SupabaseClient,membership:Membership,input:{id?:string;displayName:string;normalizedName:string}):Promise<Record<string,unknown>> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can add roster volunteers.')
  const row={...(input.id?{id:input.id}:{}),workspace_id:membership.workspace_id,display_name:input.displayName.trim(),normalized_name:input.normalizedName.trim().toLowerCase()}
  const {data:created,error}=await client.from('volunteers').insert(row).select().single()
  if(error){
    if(input.id&&error.code==='23505'){
      const {data,error:lookupError}=await client.from('volunteers').select('*').eq('workspace_id',membership.workspace_id).eq('id',input.id).maybeSingle()
      if(!lookupError&&data)return data as Record<string,unknown>
    }
    throw new Error(error.message)
  }
  return created as Record<string,unknown>
}

export async function assignHostel(client:SupabaseClient,membership:Membership,input:{id?:string;volunteerId:string;hostelId:string;activeFrom?:string|null;activeTo?:string|null}):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can change hostel assignments.')
  const {error}=await client.from('assignments').insert({...(input.id?{id:input.id}:{}),workspace_id:membership.workspace_id,volunteer_id:input.volunteerId,hostel_id:input.hostelId,active_from:input.activeFrom||null,active_to:input.activeTo||null,created_by:membership.user_id})
  if(error){
    if(input.id&&error.code==='23505'){
      const {data,error:lookupError}=await client.from('assignments').select('id').eq('workspace_id',membership.workspace_id).eq('id',input.id).maybeSingle()
      if(!lookupError&&data?.id===input.id)return
    }
    throw new Error(error.message)
  }
}

export async function endHostelAssignment(client:SupabaseClient,membership:Membership,input:{assignmentId:string;activeTo:string}):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can change hostel assignments.')
  const {error}=await client.from('assignments').update({active_to:input.activeTo}).eq('workspace_id',membership.workspace_id).eq('id',input.assignmentId)
  if(error)throw new Error(error.message)
}

export async function updateVolunteerProgress(client:SupabaseClient,membership:Membership,logId:string,changes:{visit_date?:string;sessions_taught?:number[];outcome?:'done'|'partial'|'skipped'|'rescheduled'|'swapped';notes?:string}):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can alter roster progress.')
  const {error}=await client.from('visit_logs').update({...changes,edited_by:membership.user_id,updated_at:new Date().toISOString()}).eq('workspace_id',membership.workspace_id).eq('id',logId)
  if(error)throw new Error(error.message)
}

export async function reviewVisitLog(client:SupabaseClient,membership:Membership,logId:string,supervisorNote:string):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can review visit logs.')
  const now=new Date().toISOString()
  const {error}=await client.from('visit_logs').update({supervisor_note:supervisorNote.trim(),reviewed_at:now,edited_by:membership.user_id,updated_at:now}).eq('workspace_id',membership.workspace_id).eq('id',logId)
  if(error)throw new Error(error.message)
}

export async function recordWorkspaceVisit(client:SupabaseClient,membership:Membership,input:{id?:string;hostelId:string;visitDate:string;sessionsTaught:number[];outcome:'done'|'partial'|'skipped'|'rescheduled'|'swapped';notes?:string;plannedVisitId?:string|null;volunteerId?:string}):Promise<void> {
  const volunteerId=membership.role==='supervisor'?input.volunteerId:membership.volunteer_id
  if (!volunteerId) throw new Error('Choose or link a volunteer profile before recording progress.')
  const row={...(input.id?{id:input.id}:{}),workspace_id:membership.workspace_id,volunteer_id:volunteerId,hostel_id:input.hostelId,visit_date:input.visitDate,sessions_taught:input.sessionsTaught,outcome:input.outcome,notes:input.notes||'',planned_visit_id:input.plannedVisitId||null,edited_by:membership.user_id}
  const {error}=await client.from('visit_logs').insert(row)
  if(error){
    if(input.id&&error.code==='23505'){
      const {data,error:lookupError}=await client.from('visit_logs').select('id').eq('workspace_id',membership.workspace_id).eq('id',input.id).maybeSingle()
      if(!lookupError&&data?.id===input.id)return
    }
    throw new Error(error.message)
  }
}

export async function createWorkspaceHostel(client:SupabaseClient,membership:Membership,input:{id?:string;code:string;name:string;location?:string;totalSessions?:number}):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can add hostels.')
  const {error}=await client.from('hostels').insert({...(input.id?{id:input.id}:{}),workspace_id:membership.workspace_id,code:input.code.trim().toUpperCase(),name:input.name.trim(),location:input.location?.trim()||'',total_sessions:input.totalSessions||64})
  if(error){
    if(input.id&&error.code==='23505'){
      const {data,error:lookupError}=await client.from('hostels').select('id').eq('workspace_id',membership.workspace_id).eq('id',input.id).maybeSingle()
      if(!lookupError&&data?.id===input.id)return
    }
    throw new Error(error.message)
  }
}

export async function commitReviewedImport(client:SupabaseClient,input:{workspaceId:string;workbookName:string;sourceHash:string;mapping:unknown;rows:Array<{volunteer_id:string;hostel_id:string;visit_date:string;planned_sessions:number[];source_sheet:string;source_row:number;source_values:unknown}>}):Promise<string> {
  const {data,error}=await client.rpc('commit_workspace_import',{p_workspace_id:input.workspaceId,p_workbook_name:input.workbookName,p_source_hash:input.sourceHash,p_mapping_profile:input.mapping,p_rows:input.rows})
  if(error)throw new Error(error.message)
  if(typeof data!=='string')throw new Error('Import completed but the server did not return its batch ID.')
  return data
}

export async function rollbackWorkspaceImport(client:SupabaseClient,membership:Membership,batchId:string):Promise<void> {
  if(!canManageWorkspace(membership.role))throw new Error('Only the supervisor can roll back an import batch.')
  const {error}=await client.from('planned_visits').delete().eq('workspace_id',membership.workspace_id).eq('import_batch_id',batchId)
  if(error)throw new Error(error.message)
  const {error:batchError}=await client.from('import_batches').update({status:'rolled_back'}).eq('workspace_id',membership.workspace_id).eq('id',batchId)
  if(batchError)throw new Error(batchError.message)
}

export async function signInWithEmail(client:SupabaseClient,email:string):Promise<void> {
  const {error}=await client.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:false,emailRedirectTo:typeof window==='undefined'?undefined:window.location.origin}})
  if(error)throw new Error(error.message)
}

export async function signOut(client:SupabaseClient):Promise<void> {
  const {error}=await client.auth.signOut()
  if(error)throw new Error(error.message)
}
