'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { getSupabaseClient } from '../../lib/supabase/client'
import { getCurrentMembership, type Membership } from '../../lib/supabase/workspace'
import { assignHostel, commitReviewedImport, createRosterVolunteer, createWorkspaceHostel, endHostelAssignment, loadWorkspaceSnapshot, signInWithEmail, signOut, type WorkspaceSnapshot } from '../../lib/supabase/workspaceData'
import { inspectWorkbook, mapWorkbook, type ColumnKey, type ColumnMapping, type ImportDraft, type WorkbookInspection } from '../../lib/excel/inspectWorkbook'
import { downloadWorkspaceWorkbook } from '../../lib/excel/exportWorkbook'
import { flushOutbox, getPendingWorkspaceVisits, getSyncHealth, listOutboxItems, queueWorkspaceVisit, type SyncHealth } from '../../lib/sync/outbox'
import { cacheMembership, cacheWorkspaceSnapshot, getCachedMembership, getCachedWorkspaceSnapshot, isNetworkFailure } from '../../lib/sync/workspaceCache'
import { CalendarDays, ClipboardList, LayoutDashboard, LogOut, Users, Warehouse } from 'lucide-react'

type Row = Record<string, any>
const fields: ColumnKey[] = ['sourceRow','volunteer','hostelCode','hostelName','date','day','sessions']
const fieldLabels: Record<ColumnKey,string> = { sourceRow:'Source S.No (optional)',volunteer:'Volunteer',hostelCode:'Hostel code',hostelName:'Hostel name',date:'Date',day:'Day / weekday',sessions:'Sessions' }
const norm=(value:unknown)=>String(value??'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')
const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
const niceDate=(value:string)=>new Intl.DateTimeFormat('en-IN',{day:'2-digit',month:'short',year:'numeric'}).format(new Date(`${value}T12:00:00`))

export default function SharedWorkspacePortal({onOffline}:{onOffline:()=>void}) {
  const client=getSupabaseClient()
  const [user,setUser]=useState<User|null>(null)
  const [membership,setMembership]=useState<Membership|null>(null)
  const [snapshot,setSnapshot]=useState<WorkspaceSnapshot|null>(null)
  const [pendingLocalVisits,setPendingLocalVisits]=useState<Row[]>([])
  const [syncHealth,setSyncHealth]=useState<SyncHealth>({pendingCount:0,failedCount:0,conflictCount:0,lastSyncedAt:null})
  const [syncing,setSyncing]=useState(false)
  const [isOnline,setIsOnline]=useState(false)
  const [syncHealthLoaded,setSyncHealthLoaded]=useState(false)
  const syncInFlight=useRef(false)
  const [busy,setBusy]=useState(true)
  const [email,setEmail]=useState('')
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [tab,setTab]=useState<'today'|'schedule'|'hostels'|'reports'|'team'>('today')
  const [reportFrom,setReportFrom]=useState('')
  const [reportTo,setReportTo]=useState('')
  const [visitDate,setVisitDate]=useState(localDate())
  const [hostelId,setHostelId]=useState('')
  const [volunteerId,setVolunteerId]=useState('')
  const [defaultImportVolunteerId,setDefaultImportVolunteerId]=useState('')
  const [sessions,setSessions]=useState('')
  const [plannedVisitId,setPlannedVisitId]=useState('')
  const [visitOutcome,setVisitOutcome]=useState<'done'|'partial'|'skipped'|'rescheduled'|'swapped'>('done')
  const [newVolunteer,setNewVolunteer]=useState('')
  const [newHostelCode,setNewHostelCode]=useState('')
  const [newHostelName,setNewHostelName]=useState('')
  const [newHostelLocation,setNewHostelLocation]=useState('')
  const [assignVolunteerId,setAssignVolunteerId]=useState('')
  const [assignHostelId,setAssignHostelId]=useState('')
  const [file,setFile]=useState<File|null>(null)
  const [inspection,setInspection]=useState<WorkbookInspection|null>(null)
  const [sheetName,setSheetName]=useState('')
  const [mapping,setMapping]=useState<ColumnMapping>({})

  const reload=useCallback(async(c:SupabaseClient,m:Membership)=>{
    let data:WorkspaceSnapshot
    try{
      data=await loadWorkspaceSnapshot(c,m)
      await cacheWorkspaceSnapshot(m.user_id,m.workspace_id,data)
    }catch(reason){
      if(!isNetworkFailure(reason))throw reason
      const cached=await getCachedWorkspaceSnapshot(m.user_id,m.workspace_id)
      if(!cached)throw reason
      data=cached
    }
    setSnapshot(data)
    const firstHostel=(data.hostels[0] as Row|undefined)?.id
    if(firstHostel)setHostelId(current=>current||String(firstHostel))
    const firstVolunteer=(data.volunteers[0] as Row|undefined)?.id
    if(firstVolunteer)setVolunteerId(current=>current||String(firstVolunteer))
  },[])

  const refreshSyncHealth=useCallback(async(workspaceId:string)=>{
    const health=await getSyncHealth(workspaceId)
    setSyncHealth(health)
    setSyncHealthLoaded(true)
    return health
  },[])

  const refreshPendingVisits=useCallback(async(workspaceId:string)=>{
    const rows=await getPendingWorkspaceVisits(workspaceId)
    setPendingLocalVisits(rows.map(log=>({id:log.id,workspace_id:workspaceId,volunteer_id:log.volunteerId,hostel_id:log.hostelId,visit_date:log.date,sessions_taught:log.sessionsTaught||[],outcome:log.outcome||'done',notes:log.notes||'',planned_visit_id:log.plannedVisitId||null,sync_pending:true,updated_at:log.updatedAt||log.createdAt})))
  },[])

  const syncPending=useCallback(async(c:SupabaseClient,m:Membership)=>{
    if(syncInFlight.current||!navigator.onLine)return
    syncInFlight.current=true
    setSyncing(true)
    try{
      await flushOutbox(c,m)
      await refreshSyncHealth(m.workspace_id)
      await refreshPendingVisits(m.workspace_id)
      await reload(c,m)
    }finally{
      syncInFlight.current=false
      setSyncing(false)
    }
  },[refreshPendingVisits,refreshSyncHealth,reload])

  const refreshAuth=useCallback(async(c:SupabaseClient)=>{
    const {data,error:sessionError}=await c.auth.getSession()
    if(sessionError)throw sessionError
    const currentUser=data.session?.user||null
    setUser(currentUser)
    if(!currentUser){setMembership(null);setSnapshot(null);setBusy(false);return}
    let currentMembership:Membership|null
    try{
      currentMembership=await getCurrentMembership(c)
      if(currentMembership)await cacheMembership(currentMembership)
    }catch(reason){
      if(!isNetworkFailure(reason))throw reason
      currentMembership=await getCachedMembership(currentUser.id)
      if(!currentMembership)throw reason
    }
    setMembership(currentMembership)
    if(currentMembership){await reload(c,currentMembership);await refreshSyncHealth(currentMembership.workspace_id);await refreshPendingVisits(currentMembership.workspace_id)}
    setBusy(false)
  },[refreshPendingVisits,refreshSyncHealth,reload])

  useEffect(()=>{
    if(!client){setBusy(false);return}
    let alive=true
    const updateOnline=()=>setIsOnline(navigator.onLine)
    updateOnline()
    refreshAuth(client).catch(reason=>{if(alive){setError(reason instanceof Error?reason.message:'Could not connect to the shared workspace.');setBusy(false)}})
    const {data:{subscription}}=client.auth.onAuthStateChange(()=>{
      window.setTimeout(()=>{if(alive)refreshAuth(client).catch(reason=>{if(alive){setError(reason instanceof Error?reason.message:'Could not load your workspace.');setBusy(false)}})},0)
    })
    const onVisible=()=>{if(document.visibilityState==='visible'&&user&&membership){reload(client,membership).catch(()=>{});syncPending(client,membership).catch(()=>{})}}
    const onOnline=()=>{if(user&&membership)syncPending(client,membership).catch(reason=>setError(reason instanceof Error?reason.message:'Could not sync pending changes.'))}
    const onOffline=()=>setIsOnline(false)
    document.addEventListener('visibilitychange',onVisible)
    window.addEventListener('online',onOnline)
    window.addEventListener('online',updateOnline)
    window.addEventListener('offline',onOffline)
    if(navigator.onLine&&user&&membership)syncPending(client,membership).catch(()=>{})
    return()=>{alive=false;subscription.unsubscribe();document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('online',onOnline);window.removeEventListener('online',updateOnline);window.removeEventListener('offline',onOffline)}
  },[client,refreshAuth,reload,syncPending,user,membership])

  useEffect(()=>{
    if(!client||!membership)return
    const channel=client.channel(`workspace-${membership.workspace_id}`)
    for(const table of ['hostels','assignments','planned_visits','visit_logs','volunteers'])channel.on('postgres_changes',{event:'*',schema:'public',table,filter:`workspace_id=eq.${membership.workspace_id}`},()=>reload(client,membership).catch(()=>{}))
    channel.subscribe()
    return()=>{client.removeChannel(channel)}
  },[client,membership,reload])

  useEffect(()=>{
    if(!membership)return
    const refresh=()=>refreshPendingVisits(membership.workspace_id).catch(()=>{})
    refresh()
    window.addEventListener('chalo:data-changed',refresh)
    return()=>window.removeEventListener('chalo:data-changed',refresh)
  },[membership,refreshPendingVisits])

  const volunteers=useMemo(()=>((snapshot?.volunteers||[]) as Row[]).filter(v=>v.is_active!==false),[snapshot])
  const hostels=useMemo(()=>((snapshot?.hostels||[]) as Row[]).filter(h=>!h.archived_at),[snapshot])
  const allLogs=useMemo(()=>{
    const combined=new Map<string,Row>()
    for(const log of (snapshot?.visitLogs||[]) as Row[])combined.set(String(log.id),log)
    for(const log of pendingLocalVisits)if(!combined.has(String(log.id)))combined.set(String(log.id),log)
    return [...combined.values()]
  },[snapshot,pendingLocalVisits])
  const planned=useMemo(()=>((snapshot?.plannedVisits||[]) as Row[]).sort((a,b)=>String(a.visit_date).localeCompare(String(b.visit_date))),[snapshot])
  const assignments=useMemo(()=>((snapshot?.assignments||[]) as Row[]),[snapshot])
  const reportData=useMemo(()=>{
    const inRange=(date:string)=>(!reportFrom||date>=reportFrom)&&(!reportTo||date<=reportTo)
    const plansById=new Map<string,Row>(planned.map(plan=>[String(plan.id),plan] as const))
    const logs=allLogs.filter(log=>inRange(String(log.visit_date)))
    const totals={onSchedule:0,coveredLater:0,partial:0,skipped:0,unscheduled:0}
    const byVolunteer=new Map<string,{total:number;onSchedule:number;coveredLater:number;partial:number;skipped:number}>()
    for(const log of logs){
      const volunteer=String(log.volunteer_id||'unknown')
      const stats=byVolunteer.get(volunteer)||{total:0,onSchedule:0,coveredLater:0,partial:0,skipped:0}
      stats.total+=1
      const plan=log.planned_visit_id?plansById.get(String(log.planned_visit_id)):undefined
      if(log.outcome==='skipped'){totals.skipped+=1;stats.skipped+=1}
      else if(log.outcome==='partial'){totals.partial+=1;stats.partial+=1}
      else if(!plan){totals.unscheduled+=1}
      else if(log.visit_date===plan.visit_date&&log.hostel_id===plan.hostel_id&&log.outcome==='done'){totals.onSchedule+=1;stats.onSchedule+=1}
      else{totals.coveredLater+=1;stats.coveredLater+=1}
      byVolunteer.set(volunteer,stats)
    }
    const overdue=planned.filter(plan=>plan.outcome==='planned'&&String(plan.visit_date)<localDate()&&inRange(String(plan.visit_date)))
    return {totals,overdue,byVolunteer,logCount:logs.length}
  },[allLogs,planned,reportFrom,reportTo])
  const draft:ImportDraft|null=useMemo(()=>inspection&&sheetName?mapWorkbook(inspection,sheetName,mapping):null,[inspection,sheetName,mapping])

  async function act(action:()=>Promise<unknown>,success:string):Promise<boolean>{setError('');setNotice('');try{await action();if(client&&membership){await reload(client,membership);await refreshSyncHealth(membership.workspace_id)}setNotice(success);return true}catch(reason){setError(reason instanceof Error?reason.message:'The change could not be saved.');return false}}
  async function handleLogin(event:React.FormEvent){event.preventDefault();if(!client)return;await act(()=>signInWithEmail(client,email),'Check your email for the secure sign-in link.')}
  async function handleVisit(event:React.FormEvent){
    event.preventDefault()
    if(!client||!membership)return
    const parsed=parseSessionInput(sessions)
    if(visitOutcome!=='skipped'&&!parsed.length){setError('Enter sessions like 1-2 or 1,3.');return}
    const selectedVolunteer=membership.role==='supervisor'?volunteerId:membership.volunteer_id
    if(!selectedVolunteer){setError('Your account is not linked to a volunteer profile yet.');return}
    setError('');setNotice('')
    try{
      const queued=await queueWorkspaceVisit({workspaceId:membership.workspace_id,hostelId,volunteerId:selectedVolunteer,visitDate,sessionsTaught:parsed,outcome:visitOutcome,plannedVisitId:plannedVisitId||null})
      await refreshPendingVisits(membership.workspace_id)
      setSessions('');setPlannedVisitId('');setVisitOutcome('done')
      if(navigator.onLine)await syncPending(client,membership).catch(()=>{})
      const stillQueued=(await listOutboxItems(membership.workspace_id)).some(item=>item.id===queued.id)
      await refreshSyncHealth(membership.workspace_id)
      await refreshPendingVisits(membership.workspace_id)
      setNotice(stillQueued?'Visit saved on this device. It will sync automatically when the connection is available.':'Visit saved and shared with the team.')
    }catch(reason){setError(reason instanceof Error?reason.message:'The visit could not be saved on this device.')}
  }
  function preparePlannedVisit(visit:Row){setPlannedVisitId(String(visit.id));setHostelId(String(visit.hostel_id));setVolunteerId(String(visit.volunteer_id));setVisitDate(localDate());setSessions((visit.planned_sessions||[]).join(','));setVisitOutcome('done');setTab('today')}
  async function handleWorkbook(selected:File){setError('');setNotice('');try{const result=await inspectWorkbook(selected);const first=result.sheets.find(s=>s.mappingScore>0)||result.sheets[0];setFile(selected);setInspection(result);setSheetName(first?.name||'');setMapping(first?.suggestedMapping||{});if(!first?.mappingScore)setError('I could not identify the columns automatically. Choose a worksheet and map each field below.')}catch(reason){setError(reason instanceof Error?reason.message:'Could not read this workbook.')}}
  async function importReviewed(){if(!client||!membership||!draft||!file)return;setError('');const proposed=draft.rows.map(row=>{
    const volunteerMatches=row.volunteerName?volunteers.filter(v=>norm(v.normalized_name)===norm(row.volunteerName)||norm(v.display_name)===norm(row.volunteerName)):volunteers.filter(v=>v.id===(membership.role==='worker'?membership.volunteer_id:defaultImportVolunteerId))
    const codeMatches=row.hostelCode?hostels.filter(h=>norm(h.code)===norm(row.hostelCode)):[]
    const nameMatches=row.hostelName?hostels.filter(h=>norm(h.name)===norm(row.hostelName)):[]
    const hostelMatches=nameMatches.length?nameMatches:codeMatches
    const warnings=row.warnings.filter(warning=>!(!row.volunteerName&&warning.startsWith('Volunteer is missing')&&(membership.role==='worker'||Boolean(defaultImportVolunteerId))))
    return {row,volunteer:volunteerMatches.length===1?volunteerMatches[0]:null,hostel:hostelMatches.length===1?hostelMatches[0]:null,codeCorrection:nameMatches.length===1&&row.hostelCode&&norm(row.hostelCode)!==norm(nameMatches[0].code)?{from:row.hostelCode,to:String(nameMatches[0].code)}:null,problems:[...warnings,...(volunteerMatches.length!==1?['Volunteer is missing or ambiguous; choose a default roster person or fix the name.']:[]),...(hostelMatches.length!==1?['Hostel is missing or ambiguous; correct the code/name.']:[])]}
  })
  const invalid=proposed.filter(item=>item.problems.length)
  if(invalid.length){setError(`${invalid.length} row(s) need correction before import. Nothing was imported.`);return}
  try{
    const hashBytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
    const hash=Array.from(new Uint8Array(hashBytes),b=>b.toString(16).padStart(2,'0')).join('')
    const rows=proposed.map(({row,volunteer,hostel})=>({volunteer_id:String(volunteer!.id),hostel_id:String(hostel!.id),visit_date:String(row.date),planned_sessions:row.sessions,source_sheet:row.sourceSheet,source_row:row.sourceRow,source_values:{values:row.rawValues,original_date:row.originalDate,date_correction:row.dateCorrection||null,session_correction:row.sessionCorrection||null}}))
    const batch=await commitReviewedImport(client,{workspaceId:membership.workspace_id,workbookName:file.name,sourceHash:hash,mapping:{sheet:sheetName,columns:mapping},rows})
    await reload(client,membership);setFile(null);setInspection(null);setNotice(`Imported ${rows.length} rows. Batch ${batch.slice(0,8)}.`)
  }catch(reason){setError(reason instanceof Error?reason.message:'Import failed. No partial rows were committed.')}
  }
  function exportWorkbook(){if(!snapshot)return;downloadWorkspaceWorkbook({volunteers:volunteers.map(v=>({id:String(v.id),displayName:String(v.display_name)})),hostels:hostels.map(h=>({id:String(h.id),code:String(h.code),name:String(h.name)})),assignments:assignments.map(a=>({volunteerId:String(a.volunteer_id),hostelId:String(a.hostel_id),activeFrom:a.active_from,activeTo:a.active_to})),visits:planned.map(v=>({id:String(v.id),volunteerId:String(v.volunteer_id),hostelId:String(v.hostel_id),date:String(v.visit_date),plannedSessions:v.planned_sessions||[],outcome:String(v.outcome)})),logs:allLogs.map(l=>({id:String(l.id),volunteerId:String(l.volunteer_id),hostelId:String(l.hostel_id),date:String(l.visit_date),sessionsTaught:l.sessions_taught||[],outcome:String(l.outcome),notes:String(l.notes||'')}))},'chalo-shared-workspace.xlsx')}

  if(!client)return <main className="app-shell workspace-shell"><section className="workspace-card"><p className="eyebrow">SHARED WORKSPACE SETUP</p><h1>Connect Chalo to Supabase</h1><p className="muted">Add the project URL and publishable key to <code>.env.local</code>, then restart the app. Your device-only data remains available below.</p><button className="secondary full" onClick={onOffline}>Continue with offline data</button></section></main>
  if(busy)return <main className="app-shell workspace-shell"><section className="workspace-card"><p className="eyebrow">CHALO · TEAM WORKSPACE</p><h1>Connecting…</h1><p className="muted">Loading your account and assigned hostels.</p></section></main>
  if(!user)return <main className="app-shell workspace-shell"><section className="workspace-card workspace-auth-card"><p className="eyebrow">CHALO · TEAM WORKSPACE</p><h1>Sign in to Chalo</h1><p className="muted">Use your invited team email. We’ll send a one-time sign-in link.</p><form className="workspace-form" onSubmit={handleLogin}><label htmlFor="workspace-email">Email address<input id="workspace-email" type="email" autoComplete="email" required value={email} onChange={event=>setEmail(event.target.value)} placeholder="you@example.com"/></label><button className="primary full" type="submit">Email me a sign-in link</button></form>{notice&&<p className="workspace-notice" role="status">{notice}</p>}{error&&<p className="workspace-error" role="alert">{error}</p>}<button className="ghost full" onClick={onOffline}>Use this device offline</button><p className="muted workspace-auth-footnote">Only accounts added by the workspace supervisor can access shared data.</p></section></main>
  if(!membership)return <main className="app-shell workspace-shell"><section className="workspace-card"><p className="eyebrow">ACCOUNT NEEDS ACCESS</p><h1>You’re signed in, but not on the roster yet.</h1><p className="muted">Ask Vichitra ma’am to add this account to the Chalo workspace. Signing in does not grant access by itself.</p><button className="secondary full" onClick={()=>client.auth.signOut()}>Sign out</button><button className="ghost full" onClick={onOffline}>Use this device offline</button>{error&&<p className="workspace-error" role="alert">{error}</p>}</section></main>

  const displayName=volunteers.find(v=>v.id===membership.volunteer_id)?.display_name||user.email||'Team member'
  const selectedHostel=hostels.find(h=>h.id===hostelId)
  const visibleLogs=allLogs.slice().sort((a,b)=>String(b.visit_date).localeCompare(String(a.visit_date)))
  const sections=(['today','schedule','hostels',...(membership.role==='supervisor'?['reports','team']:[])] as string[])
  const sectionLabel=(value:string)=>value==='today'?'Overview':value==='team'?'Team':value==='reports'?'Reports':value[0].toUpperCase()+value.slice(1)
  const SectionIcon=({name}:{name:string})=>{const Icon=name==='today'?LayoutDashboard:name==='schedule'?CalendarDays:name==='hostels'?Warehouse:name==='reports'?ClipboardList:Users;return <Icon size={18} aria-hidden="true"/>}
  return <main className="app-shell workspace-shell">
    <aside className="workspace-sidebar"><a className="workspace-brand" href="/" aria-label="Chalo home"><img src="/brand/chalo-logo.svg" alt="Chalo"/><span>FIELD OPERATIONS</span></a><div className="workspace-side-label">WORKSPACE</div><nav className="workspace-tabs" aria-label="Workspace sections">{sections.map(value=><button key={value} className={tab===value?'selected':''} aria-current={tab===value?'page':undefined} onClick={()=>setTab(value as typeof tab)}><SectionIcon name={value}/><span>{sectionLabel(value)}</span></button>)}</nav><div className="workspace-sidebar-bottom"><span className="workspace-user-mark">{displayName.slice(0,1).toUpperCase()}</span><div className="workspace-user-meta"><strong>{displayName}</strong><small>{membership.role==='supervisor'?'Supervisor':'Volunteer'}</small></div><button className="workspace-signout" aria-label="Sign out" title="Sign out" onClick={()=>signOut(client)}><LogOut size={17}/></button></div></aside>
    <div className="workspace-main"><header className="workspace-top"><div><p className="eyebrow">CHALO · SHARED WORKSPACE</p><h1>{tab==='today'?'Good to see you':sectionLabel(tab)}</h1><span className="workspace-role">{membership.role==='supervisor'?'Supervisor':'Assigned volunteer'}</span></div><div className="workspace-top-actions"><span className={`workspace-live ${isOnline?'is-online':'is-offline'}`}><i aria-hidden="true"/>{isOnline?'Online':'Offline'}</span><button className="ghost" onClick={()=>signOut(client)}><LogOut size={16}/> Sign out</button></div></header>
    <nav className="workspace-mobile-tabs" aria-label="Workspace sections">{sections.map(value=><button key={value} className={tab===value?'selected':''} aria-current={tab===value?'page':undefined} onClick={()=>setTab(value as typeof tab)}><SectionIcon name={value}/><span>{sectionLabel(value)}</span></button>)}</nav>
    <div className="workspace-sync-strip"><span className={`workspace-sync ${syncHealth.conflictCount||syncHealth.failedCount?'needs-attention':''}`} role="status" aria-live="polite"><span>{!isOnline?`Offline${syncHealth.pendingCount?` · ${syncHealth.pendingCount} queued`:''}`:syncing?'Syncing…':!syncHealthLoaded?'Checking sync…':syncHealth.conflictCount?`${syncHealth.conflictCount} conflict${syncHealth.conflictCount===1?'':'s'}`:syncHealth.failedCount?`${syncHealth.failedCount} failed`:syncHealth.pendingCount?`${syncHealth.pendingCount} pending`:syncHealth.lastSyncedAt?`Synced · ${new Intl.DateTimeFormat('en-IN',{hour:'2-digit',minute:'2-digit'}).format(new Date(syncHealth.lastSyncedAt))}`:'Synced'}</span><button className="ghost" onClick={()=>syncPending(client,membership).catch(reason=>setError(reason instanceof Error?reason.message:'Could not sync pending changes.'))} disabled={syncing||!isOnline} aria-label="Sync pending changes">{syncing?'Working…':'Sync now'}</button></span></div>
    {(error||notice)&&<div className={error?'workspace-error':'workspace-notice'} role={error?'alert':'status'}>{error||notice}</div>}
    {tab==='today'&&<div className="workspace-overview">
      <section className="workspace-kpis" aria-label="Workspace summary"><article><small>Assigned hostels</small><strong>{hostels.length}</strong><span>In your workspace</span></article><article><small>Visits to do</small><strong>{planned.filter(v=>v.outcome==='planned').length}</strong><span>Still planned</span></article><article><small>Visits recorded</small><strong>{allLogs.length}</strong><span>Shared activity</span></article><article><small>Volunteers</small><strong>{volunteers.length}</strong><span>{membership.role==='supervisor'?'On the roster':'In this workspace'}</span></article></section>
      <section className="workspace-card workspace-overview-scope"><p className="eyebrow">YOUR WORKSPACE</p><h2>{membership.role==='supervisor'?'Team-wide progress':'Your assigned hostels'}</h2><p className="muted">{hostels.length} hostels · {planned.length} planned visits · {allLogs.length} visit logs</p><div className="workspace-stat-row">{hostels.slice(0,4).map(h=><span className="workspace-stat" key={h.id}><b>{h.code}</b><small>{allLogs.filter(l=>l.hostel_id===h.id).length} logs</small></span>)}</div></section>
      <section className="workspace-card workspace-overview-log"><p className="eyebrow">LOG A VISIT</p><h2>Record progress</h2><form className="workspace-form" onSubmit={handleVisit}>
        <label>Hostel<select required value={hostelId} onChange={e=>setHostelId(e.target.value)}><option value="">Choose an assigned hostel</option>{hostels.map(h=><option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label>
        {membership.role==='supervisor'&&<label>Volunteer<select required value={volunteerId} onChange={e=>setVolunteerId(e.target.value)}><option value="">Choose volunteer</option>{volunteers.map(v=><option key={v.id} value={v.id}>{v.display_name}</option>)}</select></label>}
        {planned.length>0&&<label>Link to a planned visit (optional)<select value={plannedVisitId} onChange={e=>{const plan=planned.find(v=>v.id===e.target.value);if(plan)preparePlannedVisit(plan);else setPlannedVisitId('')}}><option value="">Unscheduled visit</option>{planned.map(v=><option key={v.id} value={v.id}>{niceDate(String(v.visit_date))} · {hostels.find(h=>h.id===v.hostel_id)?.code||'Hostel'} · {volunteers.find(x=>x.id===v.volunteer_id)?.display_name||'Volunteer'}</option>)}</select></label>}
        {plannedVisitId&&<p className="muted">Use the date below for the actual visit. Choose “Rescheduled (covered later / holiday)” when making up a missed planned visit.</p>}
        <label>Actual visit date<input type="date" required value={visitDate} onChange={e=>setVisitDate(e.target.value)}/></label>
        <label>What happened?<select value={visitOutcome} onChange={e=>setVisitOutcome(e.target.value as typeof visitOutcome)}><option value="done">Completed as planned</option><option value="partial">Partially completed</option><option value="rescheduled">Rescheduled (covered later / holiday)</option><option value="swapped">Visited a different hostel</option><option value="skipped">Skipped / not completed</option></select></label>
        <label>Sessions completed<input value={sessions} onChange={e=>setSessions(e.target.value)} placeholder="1-2 or 1,3"/><small>Enter a pair like 1-2 or individual sessions like 1,3. Leave blank only when skipped.</small></label>
        <button className="primary full" disabled={!hostelId||(visitOutcome!=='skipped'&&!sessions.trim())}>Save visit for the whole team</button>
      </form></section>
      <section className="workspace-card workspace-overview-activity"><div className="workspace-section-head"><div><p className="eyebrow">LATEST ACTIVITY</p><h2>Recent visits</h2></div><button className="secondary" onClick={exportWorkbook}>Export Excel</button></div><LogRows logs={visibleLogs.slice(0,8)} hostels={hostels} volunteers={volunteers}/></section>
    </div>}
    {tab==='schedule'&&<section className="workspace-card"><p className="eyebrow">PLANNED VISITS</p><h2>Schedule</h2>{planned.length?<div className="workspace-list">{planned.map(v=><article className="workspace-row" key={v.id}><div><strong>{niceDate(String(v.visit_date))} · {hostels.find(h=>h.id===v.hostel_id)?.code||'Hostel'}</strong><span>{volunteers.find(x=>x.id===v.volunteer_id)?.display_name||'Volunteer'} · {(v.planned_sessions||[]).map((s:number)=>`S${s}`).join(', ')} · {v.outcome}</span></div>{v.outcome==='planned'&&<button className="secondary" onClick={()=>preparePlannedVisit(v)}>Log visit</button>}</article>)}</div>:<p className="muted">No schedule rows yet. Import a reviewed workbook below.</p>}<WorkbookImport file={file} inspection={inspection} sheetName={sheetName} mapping={mapping} draft={draft} hostels={hostels} volunteers={volunteers} defaultVolunteerId={defaultImportVolunteerId||(membership.role==='worker'?membership.volunteer_id||'':'')} onDefaultVolunteer={setDefaultImportVolunteerId} onFile={handleWorkbook} onSheet={name=>{setSheetName(name);setMapping(inspection?.sheets.find(s=>s.name===name)?.suggestedMapping||{})}} onMapping={(key,value)=>setMapping(current=>({...current,[key]:value}))} onImport={importReviewed} supervisor={membership.role==='supervisor'} onCreateVolunteer={async name=>{await act(()=>createRosterVolunteer(client,membership,{displayName:name,normalizedName:norm(name)}),'Volunteer added. Review the workbook again to import.') }} />{error&&<p className="workspace-error" role="alert">{error}</p>}</section>}
    {tab==='reports'&&membership.role==='supervisor'&&<section className="workspace-card workspace-reports"><div><p className="eyebrow">COMPLETION & COVERAGE</p><h2>Visit outcomes</h2><p className="muted">Compare visits completed as planned with holiday makeups, unplanned coverage, partial work, skipped visits, and overdue schedule items.</p></div><div className="workspace-report-filters"><label>From<input type="date" value={reportFrom} onChange={e=>setReportFrom(e.target.value)}/></label><label>To<input type="date" value={reportTo} onChange={e=>setReportTo(e.target.value)}/></label><button className="ghost" onClick={()=>{setReportFrom('');setReportTo('')}}>Clear dates</button></div><div className="workspace-report-kpis"><article><small>As scheduled</small><strong>{reportData.totals.onSchedule}</strong></article><article><small>Covered later / changed</small><strong>{reportData.totals.coveredLater}</strong></article><article><small>Unplanned visits</small><strong>{reportData.totals.unscheduled}</strong></article><article><small>Partial · skipped</small><strong>{reportData.totals.partial} · {reportData.totals.skipped}</strong></article><article><small>Overdue planned</small><strong>{reportData.overdue.length}</strong></article></div><section className="workspace-report-section"><h3>Volunteer summary</h3>{volunteers.length?<div className="workspace-list">{volunteers.map(volunteer=>{const stats=reportData.byVolunteer.get(String(volunteer.id));return <article className="workspace-report-row" key={volunteer.id}><strong>{volunteer.display_name}</strong><span>{stats?.total||0} logs</span><span>{stats?.onSchedule||0} on plan</span><span>{stats?.coveredLater||0} makeups</span><span>{stats?.partial||0} partial</span><span>{stats?.skipped||0} skipped</span></article>})}</div>:<p className="muted">No volunteers in the roster yet.</p>}</section><section className="workspace-report-section"><h3>Overdue visits</h3>{reportData.overdue.length?<div className="workspace-list">{reportData.overdue.map(plan=><article className="workspace-row" key={plan.id}><div><strong>{niceDate(String(plan.visit_date))} · {hostels.find(h=>h.id===plan.hostel_id)?.code||'Hostel'}</strong><span>{volunteers.find(v=>v.id===plan.volunteer_id)?.display_name||'Volunteer'} · {(plan.planned_sessions||[]).map((session:number)=>`S${session}`).join(', ')}</span></div><span>Not logged</span></article>)}</div>:<p className="muted">No overdue planned visits in this date range.</p>}</section><p className="workspace-footnote">Report includes {reportData.logCount} visit logs. Pending offline logs are included and marked until they sync.</p></section>}
    {tab==='hostels'&&<section className="workspace-card"><p className="eyebrow">ASSIGNMENTS</p><h2>Hostels</h2>{hostels.length?<div className="workspace-grid">{hostels.map(h=><article className="workspace-hostel" key={h.id}><b>{h.code}</b><strong>{h.name}</strong><span>{h.location||'Location not set'}</span><small>{allLogs.filter(l=>l.hostel_id===h.id).length} visits logged</small></article>)}</div>:<p className="muted">No hostels are assigned to this account. Ask the supervisor to assign them.</p>}{membership.role==='supervisor'&&<form className="workspace-form workspace-divider" onSubmit={e=>{e.preventDefault();act(()=>createWorkspaceHostel(client,membership,{code:newHostelCode,name:newHostelName,location:newHostelLocation}),'Hostel added.');setNewHostelCode('');setNewHostelName('');setNewHostelLocation('')}}><h3>Add a hostel</h3><label>Code<input required value={newHostelCode} onChange={e=>setNewHostelCode(e.target.value)} placeholder="H6"/></label><label>Name<input required value={newHostelName} onChange={e=>setNewHostelName(e.target.value)}/></label><label>Location<input value={newHostelLocation} onChange={e=>setNewHostelLocation(e.target.value)}/></label><button className="secondary full">Add hostel</button></form>}</section>}
    {tab==='team'&&membership.role==='supervisor'&&<section className="workspace-card"><p className="eyebrow">SUPERVISOR TOOLS</p><h2>Volunteer roster</h2><div className="workspace-list">{volunteers.map(v=><article className="workspace-row" key={v.id}><strong>{v.display_name}</strong><span>{assignments.filter(a=>a.volunteer_id===v.id).map(a=>hostels.find(h=>h.id===a.hostel_id)?.code).filter(Boolean).join(', ')||'No hostel assigned'}</span></article>)}</div><form className="workspace-form workspace-divider" onSubmit={e=>{e.preventDefault();act(()=>createRosterVolunteer(client,membership,{displayName:newVolunteer,normalizedName:norm(newVolunteer)}),'Volunteer added to roster.');setNewVolunteer('')}}><h3>Add volunteer</h3><label>Name<input required value={newVolunteer} onChange={e=>setNewVolunteer(e.target.value)} placeholder="Volunteer name"/></label><button className="secondary full">Add to roster</button></form><form className="workspace-form workspace-divider" onSubmit={e=>{e.preventDefault();act(()=>assignHostel(client,membership,{volunteerId:assignVolunteerId,hostelId:assignHostelId,activeFrom:localDate()}),'Hostel assigned.');setAssignVolunteerId('');setAssignHostelId('')}}><h3>Assign a hostel</h3><label>Volunteer<select required value={assignVolunteerId} onChange={e=>setAssignVolunteerId(e.target.value)}><option value="">Choose volunteer</option>{volunteers.map(v=><option key={v.id} value={v.id}>{v.display_name}</option>)}</select></label><label>Hostel<select required value={assignHostelId} onChange={e=>setAssignHostelId(e.target.value)}><option value="">Choose hostel</option>{hostels.map(h=><option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label><button className="secondary full">Assign hostel</button></form><div className="workspace-divider"><h3>Progress</h3><LogRows logs={visibleLogs} hostels={hostels} volunteers={volunteers} onEdit={async log=>{const next=window.prompt('Update sessions (example 1-2 or 1,3)',(log.sessions_taught||[]).join(','));if(next===null)return;const parsed=parseSessionInput(next);if(!parsed.length){setError('Enter valid sessions before saving.');return}await act(()=>import('../../lib/supabase/workspaceData').then(({updateVolunteerProgress})=>updateVolunteerProgress(client,membership,String(log.id),{sessions_taught:parsed})),'Progress updated.')}}/></div><button className="secondary full" onClick={exportWorkbook}>Export full workspace Excel</button></section>}
    {tab==='team'&&membership.role==='supervisor'&&<section className="workspace-card"><p className="eyebrow">ASSIGNMENT HISTORY</p><h2>Hostel ownership</h2>{assignments.length?<div className="workspace-list">{assignments.slice().sort((a,b)=>String(b.created_at||b.active_from||'').localeCompare(String(a.created_at||a.active_from||''))).map(assignment=>{const active=!assignment.active_to||String(assignment.active_to)>=localDate();return <article className="workspace-assignment-row" key={assignment.id}><div><strong>{hostels.find(h=>h.id===assignment.hostel_id)?.code||'Hostel'} · {volunteers.find(v=>v.id===assignment.volunteer_id)?.display_name||'Volunteer'}</strong><span>{assignment.active_from?`From ${niceDate(String(assignment.active_from))}`:'Start date not recorded'}{assignment.active_to?` · Through ${niceDate(String(assignment.active_to))}`:' · Current'}</span></div>{active&&<button className="ghost" onClick={()=>{if(window.confirm('End this hostel assignment today?'))void act(()=>endHostelAssignment(client,membership,{assignmentId:String(assignment.id),activeTo:localDate()}),'Assignment ended.')}}>End assignment</button>}</article>})}</div>:<p className="muted">No assignment history recorded yet.</p>}</section>}
    <footer className="workspace-footer"><span>Shared changes sync across devices.</span><button className="ghost" onClick={onOffline}>Open device-only offline data</button></footer></div>
  </main>
}

function parseSessionInput(value:string):number[]{const out:number[]=[];for(const piece of value.split(/[,;]+/).map(s=>s.trim()).filter(Boolean)){const pair=piece.match(/^(\d+)\s*[-–]\s*(\d+)$/);if(pair){const start=Number(pair[1]),end=Number(pair[2]);if(end>=start&&end<=64)for(let i=start;i<=end;i++)out.push(i)}else{const n=Number(piece);if(Number.isInteger(n)&&n>=1&&n<=64)out.push(n)}}return [...new Set(out)].sort((a,b)=>a-b)}

function LogRows({logs,hostels,volunteers,onEdit}:{logs:Row[];hostels:Row[];volunteers:Row[];onEdit?:(log:Row)=>void}){if(!logs.length)return <p className="muted">No visit logs yet.</p>;return <div className="workspace-list">{logs.map(log=><article className="workspace-row activity-row" key={log.id}><div className="activity-date"><strong>{niceDate(String(log.visit_date))}</strong><span>{log.outcome||'Completed'}</span>{log.sync_pending&&<small className="activity-sync-pending">Saved on device · waiting to sync</small>}</div><div className="activity-hostel"><strong>{hostels.find(h=>h.id===log.hostel_id)?.code||'Hostel'}</strong><span>{hostels.find(h=>h.id===log.hostel_id)?.name||''}</span></div><div className="activity-volunteer"><span>{volunteers.find(v=>v.id===log.volunteer_id)?.display_name||'Volunteer'}</span></div><div className="activity-sessions">{(log.sessions_taught||[]).map((s:number)=>`S${s}`).join(', ')||'—'}</div>{onEdit&&<button className="ghost" onClick={()=>onEdit(log)}>Edit</button>}</article>)}</div>}

function WorkbookImport({file,inspection,sheetName,mapping,draft,hostels,volunteers,defaultVolunteerId,onDefaultVolunteer,onFile,onSheet,onMapping,onImport,supervisor,onCreateVolunteer}:{file:File|null;inspection:WorkbookInspection|null;sheetName:string;mapping:ColumnMapping;draft:ImportDraft|null;hostels:Row[];volunteers:Row[];defaultVolunteerId:string;onDefaultVolunteer:(id:string)=>void;onFile:(file:File)=>void;onSheet:(sheet:string)=>void;onMapping:(key:ColumnKey,value:number|null)=>void;onImport:()=>void;supervisor:boolean;onCreateVolunteer:(name:string)=>Promise<void>}){
  const [newName,setNewName]=useState('')
  const activeSheet=inspection?.sheets.find(sheet=>sheet.name===sheetName)
  const sourceColumn=mapping.sourceRow??undefined
  const sessionColumn=mapping.sessions??undefined
  const resolvedRows=draft?.rows.map(row=>{
    const codeHostel=hostels.find(hostel=>row.hostelCode&&norm(hostel.code)===norm(row.hostelCode))
    const nameHostels=hostels.filter(hostel=>row.hostelName&&norm(hostel.name)===norm(row.hostelName))
    const nameHostel=nameHostels.length===1?nameHostels[0]:null
    const volunteerMatches=row.volunteerName?volunteers.filter(volunteer=>norm(volunteer.normalized_name)===norm(row.volunteerName)||norm(volunteer.display_name)===norm(row.volunteerName)):defaultVolunteerId?volunteers.filter(volunteer=>volunteer.id===defaultVolunteerId):[]
    const displayWarnings=row.warnings.filter(warning=>!(!row.volunteerName&&warning.startsWith('Volunteer is missing')&&(!supervisor||Boolean(defaultVolunteerId))))
    const volunteerUnresolved=volunteerMatches.length!==1
    const hostelUnresolved=!nameHostel&&!codeHostel
    const hostelAmbiguous=nameHostels.length>1
    return {row,codeHostel,nameHostel,displayWarnings,volunteerUnresolved,hostelUnresolved,hostelAmbiguous}
  })||[]
  const reviewRows=resolvedRows.filter(({row,codeHostel,nameHostel,displayWarnings,volunteerUnresolved,hostelUnresolved,hostelAmbiguous})=>row.dateCorrection||row.sessionCorrection||displayWarnings.length>0||volunteerUnresolved||hostelUnresolved||hostelAmbiguous||(row.hostelCode&&nameHostel&&norm(row.hostelCode)!==norm(nameHostel.code))||(codeHostel&&nameHostel&&codeHostel.id!==nameHostel.id))
  const rowsToShow=reviewRows.length?reviewRows:resolvedRows.slice(0,8)
  const sessionFlags=resolvedRows.filter(({row})=>row.sourceRow===120&&String(sessionColumn===undefined?'':row.rawValues[sessionColumn]).trim()==='41,52')
  const h4Rows=resolvedRows.filter(({row})=>norm(row.hostelCode)==='h4'||norm(row.hostelName).includes('sivani'))
  const h4Sessions=new Set(h4Rows.flatMap(({row})=>row.sessions))
  const h4Gap=h4Sessions.has(33)&&h4Sessions.has(34)&&h4Sessions.has(36)&&h4Sessions.has(37)&&h4Sessions.has(38)&&h4Sessions.has(39)&&!h4Sessions.has(35)
  const workbookText=activeSheet?.rows.flat().map(String).join(' ').toLowerCase()||''
  const headerFlag=/32\s+sessions|32\s+total\s+sessions|total\s+sessions?.{0,8}32/i.test(workbookText)&&resolvedRows.some(({row})=>row.sessions.includes(64))
  return <div className="workspace-import workspace-divider">
    <h3>Review and import Excel</h3><p className="muted">The workbook stays on this device. Review the mapped rows and every proposed correction before confirming. No source workbook is uploaded.</p>
    <label className="secondary full file-button">{file?file.name:'Choose Excel file'}<input type="file" accept=".xlsx,.xls" onChange={e=>e.target.files?.[0]&&onFile(e.target.files[0])}/></label>
    {inspection&&<>
      <label>Worksheet<select value={sheetName} onChange={e=>onSheet(e.target.value)}>{inspection.sheets.map(sheet=><option key={sheet.name} value={sheet.name}>{sheet.name} ({sheet.rows.length} rows)</option>)}</select></label>
      <div className="workspace-mapping">{fields.map(key=><label key={key}>{fieldLabels[key]}<select value={mapping[key]??''} onChange={e=>onMapping(key,e.target.value===''?null:Number(e.target.value))}><option value="">Choose column</option>{activeSheet?.headers.map((header,index)=><option value={index} key={`${index}-${header}`}>{header||`Column ${index+1}`}</option>)}</select></label>)}</div>
      {supervisor&&draft?.rows.some(row=>!row.volunteerName)&&<label>Volunteer for rows with blank names<select value={defaultVolunteerId} onChange={e=>onDefaultVolunteer(e.target.value)}><option value="">Choose a roster volunteer</option>{volunteers.map(volunteer=><option key={volunteer.id} value={volunteer.id}>{volunteer.display_name}</option>)}</select></label>}
      {draft&&<><p className="muted">{draft.rows.length} source rows retained. {reviewRows.length?`${reviewRows.length} rows need attention or contain a proposed correction.`:'No corrections or warnings found; showing a sample.'}</p>
        {rowsToShow.map(({row,codeHostel,nameHostel,displayWarnings,volunteerUnresolved,hostelUnresolved,hostelAmbiguous})=>{
          const hostelCorrection=Boolean(row.hostelCode&&nameHostel&&norm(row.hostelCode)!==norm(nameHostel.code))||(codeHostel&&nameHostel&&codeHostel.id!==nameHostel.id)
          const rawSessions=sessionColumn===undefined?'':String(row.rawValues[sessionColumn]??'')
          const exactFlag=row.sourceRow===120&&rawSessions.trim()==='41,52'
          return <div className="workspace-review-row" key={`${row.sourceSheet}-${row.sourceRow}`}>
            <strong>S.No {row.sourceRow}{sourceColumn===undefined?' (worksheet row number)':''}: {row.volunteerName||(defaultVolunteerId?volunteers.find(v=>v.id===defaultVolunteerId)?.display_name:'Volunteer unresolved')} · {hostelCorrection?`${row.hostelCode||codeHostel?.code} → ${nameHostel?.code||'unresolved'} (hostel name is the source of truth)`:row.hostelCode||row.hostelName||'Hostel unresolved'}</strong>
            <span>{row.dateCorrection?`Date ${row.originalDate} → ${row.dateCorrection.to} · ${row.dateCorrection.reason}`:row.date||'Date unresolved'} · Sessions {row.sessionCorrection?`${row.sessionCorrection.from} → ${row.sessionCorrection.to.join(', ')} · ${row.sessionCorrection.reason}`:row.sessions.join(', ')||'unresolved'}</span>
            {exactFlag&&<small>FLAG ONLY · Original sessions “41,52”; the possible “51,52” correction is not applied. Confirm the workbook value before import.</small>}
            {volunteerUnresolved&&<small>Volunteer is unresolved or ambiguous. Add a roster name or set the explicit default above.</small>}
            {hostelUnresolved&&<small>Hostel is unresolved. Match the code or exact hostel name to an existing hostel first.</small>}
            {hostelAmbiguous&&<small>Hostel name matches more than one roster record. Review the hostel identity before import.</small>}
            {displayWarnings.length>0&&<small>{displayWarnings.join(' ')}</small>}
          </div>
        })}
        {sessionFlags.length>0&&<p className="workspace-warning">Flag only: S.No 120 sessions 41,52 may need confirmation. The value stays unchanged.</p>}
        {h4Gap&&<p className="workspace-warning">FLAG ONLY · Original H4 sequence: 33,34 → 36,37 → 38,39. Proposed issue: session 35 is skipped. Reason: sequence gap requires user review.</p>}
        {headerFlag&&<p className="workspace-warning">FLAG ONLY · Original header: 32 sessions. Proposed comparison: numbering reaches session 64. Reason: confirm which total defines the plan.</p>}
        {supervisor&&<form className="workspace-form" onSubmit={e=>{e.preventDefault();if(newName)onCreateVolunteer(newName).then(()=>setNewName(''))}}><label>Add a roster name missing from this workbook match<input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="Exact volunteer name"/></label><button className="ghost" disabled={!newName}>Add roster volunteer</button></form>}
        <button className="primary full" onClick={onImport} disabled={!draft.rows.length}>Confirm reviewed import</button>
      </>}
    </>}
  </div>
}
