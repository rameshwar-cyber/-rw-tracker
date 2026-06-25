import { useState, useEffect, useCallback } from "react";

// ── Google Sheets API URL ─────────────────────────────────────
const SHEET_URL = "https://script.google.com/macros/s/AKfycbwEUb8KsYcvwLVV9ug5_6xxR8eOkoBMmyQVdGU8oU9UNLT1LwvZWS8wYobXv_rlWCLXfw/exec";

const CATEGORIES  = ["Curate Quality Content", "Pragati AI Content", "Team"];
const SMART_GOALS = ["Question Bank","TLM","Morning Assembly","Induction Presentation","Onboarding","Self Development","Meeting","Question Paper","Other"];
const WORK_TYPES  = ["New", "Revise", "Review"];
const STATUSES    = ["Planned","In Progress","On Hold","Completed","Cancelled"];
const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAY_NAMES   = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

const SM = {
  "Planned":     { color:"#4f46e5", bg:"#ede9fe", dot:"#6366f1", border:"#a5b4fc" },
  "In Progress": { color:"#b45309", bg:"#fef3c7", dot:"#f59e0b", border:"#fcd34d" },
  "On Hold":     { color:"#475569", bg:"#f1f5f9", dot:"#94a3b8", border:"#cbd5e1" },
  "Completed":   { color:"#15803d", bg:"#dcfce7", dot:"#22c55e", border:"#86efac" },
  "Cancelled":   { color:"#b91c1c", bg:"#fee2e2", dot:"#ef4444", border:"#fca5a5" },
};

function pad(n)    { return String(n).padStart(2,"0"); }
function nowISO()  { return new Date().toISOString().slice(0,10); }
function fmt(n)    { return (parseFloat(n)||0).toFixed(1); }
function fmtHuman(d) { return new Date(d+"T12:00:00").toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"}); }
function fmtTime(ts) { if (!ts) return ""; return new Date(ts).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}); }
function addDays(iso,n) { const d=new Date(iso+"T12:00:00"); d.setDate(d.getDate()+n); return d.toISOString().slice(0,10); }
function nextWorkDay(iso,dir) { let d=addDays(iso,dir); while(new Date(d+"T12:00:00").getDay()===0) d=addDays(d,dir); return d; }
function genId() { return "T"+Date.now()+Math.floor(Math.random()*1000); }

function getWeeksForMonth(year,month) {
  const days=new Date(year,month+1,0).getDate();
  const all=[];
  for(let d=1;d<=days;d++) { if(new Date(year,month,d).getDay()!==0) all.push(`${year}-${pad(month+1)}-${pad(d)}`); }
  const weeks=[]; let cur=[];
  all.forEach(d=>{ if(new Date(d+"T12:00:00").getDay()===1&&cur.length>0){weeks.push(cur);cur=[];} cur.push(d); });
  if(cur.length) weeks.push(cur);
  return weeks.map((dates,i)=>({ num:i+1, dates, label:`Week ${pad(i+1)}: ${dates[0].slice(8)}–${dates[dates.length-1].slice(8)} ${MONTH_NAMES[month].slice(0,3)}` }));
}
function getWeekDatesFor(iso) {
  const d=new Date(iso+"T12:00:00"), dow=d.getDay();
  const mon=new Date(d); mon.setDate(d.getDate()-(dow===0?6:dow-1));
  const dates=[]; for(let i=0;i<6;i++){const nd=new Date(mon);nd.setDate(mon.getDate()+i);dates.push(nd.toISOString().slice(0,10));} return dates;
}
function weekLabel(iso) {
  const d=new Date(iso+"T12:00:00"),m=d.getMonth(),y=d.getFullYear();
  const wks=getWeeksForMonth(y,m);
  const w=wks.find(w=>w.dates.includes(iso));
  return w?`Week ${pad(w.num)} - ${MONTH_NAMES[m]} ${y}`:"";
}

const EMPTY_PLAN   = (date) => ({ category:CATEGORIES[0], smartGoal:SMART_GOALS[0], actionPoints:"", workType:WORK_TYPES[0], estTime:"", quantity:"", date:date||nowISO(), deadline:"", remarks:"" });
const EMPTY_UNPLAN = (date) => ({ category:CATEGORIES[0], smartGoal:SMART_GOALS[0], actionPoints:"", workType:WORK_TYPES[0], estTime:"", actualTime:"", quantity:"", date:date||nowISO(), deadline:"", remarks:"" });

// ── Sheet API helpers ─────────────────────────────────────────
async function sheetGet() {
  const r = await fetch(SHEET_URL);
  const data = await r.json();
  if (!data.success) throw new Error(data.error);
  return data.tasks;
}
async function sheetPost(body) {
  const r = await fetch(SHEET_URL, {
    method:"POST",
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!data.success) throw new Error(data.error);
  return data;
}

export default function App() {
  const todayActual = nowISO();
  const [tasks,          setTasks]         = useState([]);
  const [syncStatus,     setSyncStatus]    = useState("idle"); // idle | loading | saving | error | ok
  const [syncMsg,        setSyncMsg]       = useState("");
  const [tab,            setTab]           = useState("today");
  const [viewDate,       setViewDate]      = useState(todayActual);
  const [viewYear,       setViewYear]      = useState(new Date().getFullYear());
  const [viewMonth,      setViewMonth]     = useState(new Date().getMonth());
  const [activeWeek,     setActiveWeek]    = useState(1);
  const [showPlanForm,   setShowPlanForm]  = useState(false);
  const [showUnplan,     setShowUnplan]    = useState(false);
  const [planForm,       setPlanForm]      = useState(()=>EMPTY_PLAN());
  const [unplanForm,     setUnplanForm]    = useState(()=>EMPTY_UNPLAN());
  const [editId,         setEditId]        = useState(null);
  const [showMonthPicker,setShowMonthPicker]=useState(false);
  const [,               setTick]          = useState(0);

  useEffect(()=>{ const iv=setInterval(()=>setTick(t=>t+1),15000); return()=>clearInterval(iv); },[]);

  // ── Load from sheet on mount ──────────────────────────────
  const loadFromSheet = useCallback(async () => {
    setSyncStatus("loading"); setSyncMsg("Syncing with Google Sheets…");
    try {
      const sheetTasks = await sheetGet();
      // Merge: sheet is source of truth, but preserve local timer state
      setTasks(prev => {
        const merged = sheetTasks.map(st => {
          const local = prev.find(lt => lt.id === st.id);
          return local ? { ...st, timerRunning:local.timerRunning, timerStart:local.timerStart, startTs:local.startTs, lastStopTs:local.lastStopTs, endTs:local.endTs } : { ...st, timerRunning:false };
        });
        return merged;
      });
      setSyncStatus("ok"); setSyncMsg("Synced ✓");
      setTimeout(()=>setSyncStatus("idle"),3000);
    } catch(e) {
      setSyncStatus("error"); setSyncMsg("Sync failed: "+e.message);
    }
  }, []);

  useEffect(()=>{ loadFromSheet(); },[loadFromSheet]);

  // ── CRUD with sheet sync ──────────────────────────────────
  async function addTask(t) {
    t.id = t.id || genId();
    setTasks(p=>[...p,t]); // optimistic
    setSyncStatus("saving"); setSyncMsg("Saving to sheet…");
    try {
      await sheetPost({ action:"create", task: taskToSheetObj(t) });
      setSyncStatus("ok"); setSyncMsg("Saved ✓");
      setTimeout(()=>setSyncStatus("idle"),2000);
    } catch(e) { setSyncStatus("error"); setSyncMsg("Save failed: "+e.message); }
  }

  async function updateTask(id, patch) {
    let updated;
    setTasks(p=>p.map(t=>{ if(t.id===id){updated={...t,...patch};return updated;} return t; }));
    // Only sync non-timer fields to sheet
    const noSync = ["timerRunning","timerStart","startTs","lastStopTs"];
    const isTimerOnly = Object.keys(patch).every(k=>noSync.includes(k));
    if (isTimerOnly) return;
    setSyncStatus("saving"); setSyncMsg("Updating sheet…");
    try {
      const full = {...tasks.find(t=>t.id===id)||{}, ...patch};
      await sheetPost({ action:"update", task: taskToSheetObj(full) });
      setSyncStatus("ok"); setSyncMsg("Saved ✓");
      setTimeout(()=>setSyncStatus("idle"),2000);
    } catch(e) { setSyncStatus("error"); setSyncMsg("Save failed: "+e.message); }
  }

  async function deleteTask(id) {
    if (!confirm("Delete this task?")) return;
    setTasks(p=>p.filter(t=>t.id!==id));
    setSyncStatus("saving"); setSyncMsg("Deleting from sheet…");
    try {
      await sheetPost({ action:"delete", id });
      setSyncStatus("ok"); setSyncMsg("Deleted ✓");
      setTimeout(()=>setSyncStatus("idle"),2000);
    } catch(e) { setSyncStatus("error"); setSyncMsg("Delete failed: "+e.message); }
  }

  function taskToSheetObj(t) {
    const d=new Date(t.date+"T12:00:00"),m=d.getMonth(),y=d.getFullYear();
    const wks=getWeeksForMonth(y,m);
    const w=wks.find(w=>w.dates.includes(t.date));
    return {
      id:           t.id,
      date:         t.date,
      weekNum:      w ? `Week ${pad(w.num)}` : "",
      smartGoal:    t.smartGoal,
      category:     t.category,
      actionPoints: t.actionPoints,
      workType:     t.workType,
      quantity:     t.quantity||"",
      estTime:      t.estTime||"",
      actualTime:   fmt(getElapsed(t)),
      planned:      t.planned!==false,
      status:       t.status||"Planned",
      deadline:     t.deadline||"",
      deliveryDate: t.status==="Completed"?(t.endTs?new Date(t.endTs).toISOString().slice(0,10):""):"",
      remarks:      t.remarks||"",
    };
  }

  // ── Timer ─────────────────────────────────────────────────
  function getElapsed(t) {
    const base=parseFloat(t.actualTime)||0;
    if(!t.timerRunning||!t.timerStart) return base;
    return base+(Date.now()-t.timerStart)/3600000;
  }
  function startTimer(t) {
    if(["Completed","Cancelled"].includes(t.status)) return;
    updateTask(t.id,{timerRunning:true,timerStart:Date.now(),status:"In Progress",startTs:t.startTs||Date.now()});
  }
  async function stopTimer(t) {
    const added=(Date.now()-t.timerStart)/3600000;
    const newActual=fmt((parseFloat(t.actualTime)||0)+added);
    let updated;
    setTasks(p=>p.map(x=>{ if(x.id===t.id){updated={...x,timerRunning:false,timerStart:null,actualTime:newActual,lastStopTs:Date.now()};return updated;} return x; }));
    setSyncStatus("saving"); setSyncMsg("Updating sheet…");
    try {
      await sheetPost({ action:"update", task: taskToSheetObj({...t,timerRunning:false,actualTime:newActual}) });
      setSyncStatus("ok"); setSyncMsg("Saved ✓");
      setTimeout(()=>setSyncStatus("idle"),2000);
    } catch(e) { setSyncStatus("error"); setSyncMsg("Save failed: "+e.message); }
  }
  function changeStatus(id,status) {
    const task=tasks.find(t=>t.id===id); if(!task) return;
    const patch={status};
    if(task.timerRunning&&["Completed","On Hold","Cancelled"].includes(status)){
      patch.actualTime=fmt((parseFloat(task.actualTime)||0)+(Date.now()-task.timerStart)/3600000);
      patch.timerRunning=false; patch.timerStart=null; patch.lastStopTs=Date.now();
    }
    if(status==="Completed") patch.endTs=Date.now();
    updateTask(id,patch);
  }

  function savePlan() {
    if(!planForm.actionPoints.trim()) return alert("Action Points required.");
    if(editId){ 
      updateTask(editId,{...planForm,planned:true});
      setEditId(null);
    } else {
      addTask({...planForm,planned:true,status:"Planned",actualTime:"",timerRunning:false,id:genId()});
    }
    setPlanForm(EMPTY_PLAN()); setShowPlanForm(false);
  }
  function saveUnplan() {
    if(!unplanForm.actionPoints.trim()) return alert("Action Points required.");
    addTask({...unplanForm,planned:false,status:unplanForm.actualTime?"Completed":"Planned",timerRunning:false,id:genId()});
    setUnplanForm(EMPTY_UNPLAN()); setShowUnplan(false);
  }

  function goMonth(delta) {
    let m=viewMonth+delta,y=viewYear;
    if(m>11){m=0;y++;} if(m<0){m=11;y--;}
    setViewMonth(m); setViewYear(y); setActiveWeek(1); setShowMonthPicker(false);
  }

  // ── Data slices ───────────────────────────────────────────
  const weeks        = getWeeksForMonth(viewYear,viewMonth);
  const activeWInfo  = weeks.find(w=>w.num===activeWeek)||weeks[0];
  const monthPrefix  = `${viewYear}-${pad(viewMonth+1)}`;
  const monthTasks   = tasks.filter(t=>t.date&&t.date.startsWith(monthPrefix));
  const activeWTasks = activeWInfo ? tasks.filter(t=>activeWInfo.dates.includes(t.date)) : [];
  const thisWeekDates= getWeekDatesFor(todayActual);
  const thisWeekTasks= tasks.filter(t=>thisWeekDates.includes(t.date));
  const isToday      = viewDate===todayActual;
  const viewDateTasks= tasks.filter(t=>t.date===viewDate);
  const incomplete   = tasks.filter(t=>["Planned","In Progress","On Hold"].includes(t.status));
  const inProg       = incomplete.filter(t=>t.status==="In Progress");
  const onHold       = incomplete.filter(t=>t.status==="On Hold");
  const pendingAll   = incomplete.filter(t=>t.status==="Planned");
  const viewDone     = viewDateTasks.filter(t=>t.status==="Completed");
  const viewCancel   = viewDateTasks.filter(t=>t.status==="Cancelled");
  const viewPlanned  = viewDateTasks.filter(t=>t.status==="Planned");
  const viewInProg   = viewDateTasks.filter(t=>t.status==="In Progress");
  const viewOnHold   = viewDateTasks.filter(t=>t.status==="On Hold");
  const totalEst     = monthTasks.reduce((s,t)=>s+(parseFloat(t.estTime)||0),0);
  const totalAct     = monthTasks.reduce((s,t)=>s+getElapsed(t),0);

  // ── Styles ────────────────────────────────────────────────
  const card={background:"#fff",borderRadius:12,boxShadow:"0 1px 4px rgba(0,0,0,0.07)",overflow:"hidden",marginBottom:14};
  const fld={width:"100%",border:"1px solid #e2e8f0",borderRadius:8,padding:"7px 11px",fontSize:13,background:"#fff",boxSizing:"border-box"};
  const lbl={display:"block",fontSize:11,fontWeight:600,color:"#64748b",marginBottom:4,textTransform:"uppercase",letterSpacing:"0.05em"};

  // ── Sync banner ───────────────────────────────────────────
  function SyncBar() {
    if(syncStatus==="idle") return null;
    const colors={loading:"#0891b2",saving:"#d97706",ok:"#15803d",error:"#dc2626"};
    const icons={loading:"⟳",saving:"⟳",ok:"✓",error:"✗"};
    return (
      <div style={{position:"fixed",top:0,left:0,right:0,zIndex:300,background:colors[syncStatus],color:"#fff",padding:"6px 16px",fontSize:12,fontWeight:600,textAlign:"center",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <span>{icons[syncStatus]} {syncMsg}</span>
        {syncStatus==="error"&&<button onClick={loadFromSheet} style={{background:"rgba(255,255,255,0.2)",border:"none",borderRadius:6,color:"#fff",padding:"2px 10px",cursor:"pointer",fontSize:11}}>Retry</button>}
      </div>
    );
  }

  // ── Status row ────────────────────────────────────────────
  function StatusRow({t}) {
    return (
      <div style={{display:"flex",gap:4,flexWrap:"wrap",marginTop:8}}>
        {STATUSES.map(s=>{
          const active=t.status===s,m=SM[s];
          return <button key={s} onClick={()=>changeStatus(t.id,s)} style={{padding:"3px 10px",fontSize:11,fontWeight:700,borderRadius:20,cursor:"pointer",border:`1.5px solid ${active?m.border:"#e2e8f0"}`,background:active?m.bg:"#fff",color:active?m.color:"#94a3b8"}}>
            {active&&<span style={{display:"inline-block",width:6,height:6,borderRadius:"50%",background:m.dot,marginRight:4,verticalAlign:"middle"}}/>}{s}
          </button>;
        })}
      </div>
    );
  }

  // ── TaskCard ──────────────────────────────────────────────
  function TaskCard({t,showDate}) {
    const elapsed=getElapsed(t),est=parseFloat(t.estTime)||0;
    const over=elapsed>est&&est>0,canStart=!["Completed","Cancelled"].includes(t.status);
    const isPast=t.date<todayActual&&!["Completed","Cancelled"].includes(t.status);
    const lc=t.timerRunning?"#f59e0b":t.status==="Completed"?"#22c55e":t.status==="On Hold"?"#94a3b8":t.status==="Cancelled"?"#ef4444":t.planned?"#6366f1":"#f97316";
    return (
      <div style={{borderLeft:`4px solid ${lc}`,padding:"12px 14px",borderBottom:"1px solid #f8fafc",background:t.timerRunning?"#fffbeb":"#fff"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{display:"flex",alignItems:"center",gap:5,flexWrap:"wrap"}}>
              {!t.planned&&<span style={{background:"#fff7ed",color:"#c2410c",fontSize:10,fontWeight:700,borderRadius:4,padding:"1px 6px"}}>UNPLANNED</span>}
              {isPast&&<span style={{background:"#fef2f2",color:"#b91c1c",fontSize:10,fontWeight:700,borderRadius:4,padding:"1px 6px"}}>OVERDUE</span>}
              <span style={{fontWeight:600,color:t.status==="Cancelled"?"#94a3b8":"#1e293b",fontSize:13,textDecoration:t.status==="Cancelled"?"line-through":"none"}}>{t.actionPoints}</span>
            </div>
            <div style={{display:"flex",gap:5,marginTop:5,flexWrap:"wrap"}}>
              <span style={{background:"#ede9fe",color:"#5b21b6",borderRadius:4,padding:"2px 7px",fontSize:11,fontWeight:600}}>{t.category}</span>
              <span style={{background:"#fef3c7",color:"#92400e",borderRadius:4,padding:"2px 7px",fontSize:11}}>{t.smartGoal}</span>
              <span style={{background:"#f1f5f9",color:"#475569",borderRadius:4,padding:"2px 7px",fontSize:11}}>{t.workType}</span>
            </div>
            <div style={{fontSize:11,color:"#94a3b8",marginTop:5,display:"flex",gap:10,flexWrap:"wrap"}}>
              {showDate&&<span>📅 {t.date}</span>}
              {est>0&&<span>Est <b style={{color:"#4f46e5"}}>{fmt(est)}h</b></span>}
              {elapsed>0&&<span>Actual <b style={{color:over?"#dc2626":"#16a34a"}}>{fmt(elapsed)}h</b></span>}
              {t.deadline&&<span>⏰ {t.deadline}</span>}
              {t.timerRunning&&<span style={{color:"#d97706",fontWeight:700}}>⏱ Running…</span>}
              {t.startTs&&<span>{fmtTime(t.startTs)}{t.lastStopTs||t.endTs?` → ${fmtTime(t.lastStopTs||t.endTs)}`:""}</span>}
            </div>
            {t.remarks&&<div style={{fontSize:11,color:"#6366f1",marginTop:3}}>💬 {t.remarks}</div>}
            <StatusRow t={t}/>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:5,alignItems:"flex-end",flexShrink:0}}>
            {canStart&&!t.timerRunning&&<button onClick={()=>startTimer(t)} style={{background:"#22c55e",color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,fontWeight:700,cursor:"pointer"}}>▶ Start</button>}
            {t.timerRunning&&<button onClick={()=>stopTimer(t)} style={{background:"#ef4444",color:"#fff",border:"none",borderRadius:8,padding:"6px 14px",fontSize:12,fontWeight:700,cursor:"pointer"}}>⏹ Stop</button>}
            <div style={{display:"flex",gap:4,marginTop:2}}>
              <button onClick={()=>{setEditId(t.id);setPlanForm({category:t.category,smartGoal:t.smartGoal,actionPoints:t.actionPoints,workType:t.workType,estTime:t.estTime,quantity:t.quantity||"",date:t.date,deadline:t.deadline||"",remarks:t.remarks||""});setShowPlanForm(true);setTab("week");}}
                style={{background:"#ede9fe",color:"#5b21b6",border:"none",borderRadius:6,padding:"4px 9px",fontSize:11,cursor:"pointer",fontWeight:600}}>Edit</button>
              <button onClick={()=>deleteTask(t.id)} style={{background:"#fee2e2",color:"#dc2626",border:"none",borderRadius:6,padding:"4px 9px",fontSize:11,cursor:"pointer",fontWeight:600}}>Del</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function SecHeader({icon,label,count,color,bg}) {
    return (
      <div style={{padding:"9px 14px",background:bg||"#f8fafc",borderBottom:"1px solid #e2e8f0",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <span style={{fontSize:12,fontWeight:700,color:color||"#64748b"}}>{icon} {label}</span>
        <span style={{background:"#fff",color:color||"#64748b",borderRadius:10,padding:"1px 9px",fontSize:11,fontWeight:700,border:`1px solid ${color||"#e2e8f0"}`}}>{count}</span>
      </div>
    );
  }

  function MonthPicker() {
    const [py,setPy]=useState(viewYear);
    return (
      <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.4)",zIndex:200,display:"flex",alignItems:"center",justifyContent:"center"}} onClick={()=>setShowMonthPicker(false)}>
        <div style={{background:"#fff",borderRadius:16,padding:20,width:300,boxShadow:"0 8px 32px rgba(0,0,0,0.2)"}} onClick={e=>e.stopPropagation()}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
            <button onClick={()=>setPy(y=>y-1)} style={{background:"#f1f5f9",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:16}}>‹</button>
            <span style={{fontWeight:700,fontSize:16,color:"#1e293b"}}>{py}</span>
            <button onClick={()=>setPy(y=>y+1)} style={{background:"#f1f5f9",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:16}}>›</button>
          </div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
            {MONTH_NAMES.map((m,i)=>{
              const active=py===viewYear&&i===viewMonth;
              return <button key={m} onClick={()=>{setViewYear(py);setViewMonth(i);setActiveWeek(1);setShowMonthPicker(false);}} style={{padding:"8px 4px",borderRadius:8,border:"none",cursor:"pointer",fontSize:13,fontWeight:600,background:active?"#4f46e5":"#f8fafc",color:active?"#fff":"#1e293b"}}>{m.slice(0,3)}</button>;
            })}
          </div>
          <button onClick={()=>setShowMonthPicker(false)} style={{width:"100%",marginTop:14,padding:"8px",background:"#f1f5f9",border:"none",borderRadius:8,cursor:"pointer",fontWeight:600,color:"#475569"}}>Cancel</button>
        </div>
      </div>
    );
  }

  function MonthNav() {
    return (
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:14}}>
        <button onClick={()=>goMonth(-1)} style={{background:"#e2e8f0",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:15,color:"#475569"}}>‹</button>
        <button onClick={()=>setShowMonthPicker(true)} style={{flex:1,background:"#fff",border:"1px solid #e2e8f0",borderRadius:8,padding:"7px",cursor:"pointer",fontWeight:700,fontSize:14,color:"#1e293b",textAlign:"center"}}>{MONTH_NAMES[viewMonth]} {viewYear} ▾</button>
        <button onClick={()=>goMonth(1)} style={{background:"#e2e8f0",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:15,color:"#475569"}}>›</button>
      </div>
    );
  }

  function PlanForm() {
    return (
      <div style={{padding:16,background:"#f8fafc"}}>
        <div style={{fontWeight:700,color:"#3730a3",marginBottom:12,fontSize:14}}>{editId?"✏️ Edit Task":"➕ Plan a Task"}</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={lbl}>Date</label><input type="date" value={planForm.date} onChange={e=>setPlanForm(f=>({...f,date:e.target.value}))} style={fld}/></div>
          <div><label style={lbl}>Work Type</label><select value={planForm.workType} onChange={e=>setPlanForm(f=>({...f,workType:e.target.value}))} style={fld}>{WORK_TYPES.map(w=><option key={w}>{w}</option>)}</select></div>
          <div><label style={lbl}>Category</label><select value={planForm.category} onChange={e=>setPlanForm(f=>({...f,category:e.target.value}))} style={fld}>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></div>
          <div><label style={lbl}>Smart Goal</label><select value={planForm.smartGoal} onChange={e=>setPlanForm(f=>({...f,smartGoal:e.target.value}))} style={fld}>{SMART_GOALS.map(g=><option key={g}>{g}</option>)}</select></div>
          <div><label style={lbl}>Est. Time (hrs)</label><input type="number" min="0" step="0.5" value={planForm.estTime} onChange={e=>setPlanForm(f=>({...f,estTime:e.target.value}))} placeholder="0.0" style={fld}/></div>
          <div><label style={lbl}>Quantity</label><input type="number" min="0" value={planForm.quantity} onChange={e=>setPlanForm(f=>({...f,quantity:e.target.value}))} placeholder="1" style={fld}/></div>
          <div><label style={lbl}>Deadline</label><input type="date" value={planForm.deadline} onChange={e=>setPlanForm(f=>({...f,deadline:e.target.value}))} style={fld}/></div>
          <div><label style={lbl}>Remarks</label><input value={planForm.remarks} onChange={e=>setPlanForm(f=>({...f,remarks:e.target.value}))} placeholder="Optional…" style={fld}/></div>
        </div>
        <div style={{marginTop:10}}><label style={lbl}>Action Points</label><input value={planForm.actionPoints} onChange={e=>setPlanForm(f=>({...f,actionPoints:e.target.value}))} placeholder="Describe the task…" style={fld}/></div>
        <div style={{display:"flex",gap:8,marginTop:12}}>
          <button onClick={savePlan} style={{background:"#4f46e5",color:"#fff",border:"none",borderRadius:8,padding:"8px 20px",fontWeight:700,fontSize:13,cursor:"pointer"}}>{editId?"Update":"Add to Plan"}</button>
          <button onClick={()=>{setShowPlanForm(false);setEditId(null);setPlanForm(EMPTY_PLAN());}} style={{background:"#e2e8f0",color:"#475569",border:"none",borderRadius:8,padding:"8px 16px",fontWeight:600,fontSize:13,cursor:"pointer"}}>Cancel</button>
        </div>
      </div>
    );
  }

  function UnplanForm() {
    return (
      <div style={{padding:16,background:"#fff7ed"}}>
        <div style={{fontWeight:700,color:"#c2410c",marginBottom:12,fontSize:14}}>⚡ Log Unplanned Task</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
          <div><label style={lbl}>Date</label><input type="date" value={unplanForm.date} onChange={e=>setUnplanForm(f=>({...f,date:e.target.value}))} style={fld}/></div>
          <div><label style={lbl}>Work Type</label><select value={unplanForm.workType} onChange={e=>setUnplanForm(f=>({...f,workType:e.target.value}))} style={fld}>{WORK_TYPES.map(w=><option key={w}>{w}</option>)}</select></div>
          <div><label style={lbl}>Category</label><select value={unplanForm.category} onChange={e=>setUnplanForm(f=>({...f,category:e.target.value}))} style={fld}>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></div>
          <div><label style={lbl}>Smart Goal</label><select value={unplanForm.smartGoal} onChange={e=>setUnplanForm(f=>({...f,smartGoal:e.target.value}))} style={fld}>{SMART_GOALS.map(g=><option key={g}>{g}</option>)}</select></div>
          <div><label style={lbl}>Est. Time (hrs)</label><input type="number" min="0" step="0.5" value={unplanForm.estTime} onChange={e=>setUnplanForm(f=>({...f,estTime:e.target.value}))} placeholder="0.0" style={fld}/></div>
          <div><label style={lbl}>Actual Time (hrs)</label><input type="number" min="0" step="0.5" value={unplanForm.actualTime} onChange={e=>setUnplanForm(f=>({...f,actualTime:e.target.value}))} placeholder="0.0" style={fld}/></div>
          <div><label style={lbl}>Deadline</label><input type="date" value={unplanForm.deadline||""} onChange={e=>setUnplanForm(f=>({...f,deadline:e.target.value}))} style={fld}/></div>
          <div><label style={lbl}>Remarks</label><input value={unplanForm.remarks} onChange={e=>setUnplanForm(f=>({...f,remarks:e.target.value}))} placeholder="Optional…" style={fld}/></div>
        </div>
        <div style={{marginTop:10}}><label style={lbl}>Action Points</label><input value={unplanForm.actionPoints} onChange={e=>setUnplanForm(f=>({...f,actionPoints:e.target.value}))} placeholder="What came up?" style={fld}/></div>
        <div style={{display:"flex",gap:8,marginTop:12}}>
          <button onClick={saveUnplan} style={{background:"#f97316",color:"#fff",border:"none",borderRadius:8,padding:"8px 20px",fontWeight:700,fontSize:13,cursor:"pointer"}}>Save</button>
          <button onClick={()=>{setShowUnplan(false);setUnplanForm(EMPTY_UNPLAN());}} style={{background:"#e2e8f0",color:"#475569",border:"none",borderRadius:8,padding:"8px 16px",fontWeight:600,fontSize:13,cursor:"pointer"}}>Cancel</button>
        </div>
      </div>
    );
  }

  // ── RENDER ────────────────────────────────────────────────
  return (
    <div style={{fontFamily:"'Inter',sans-serif",background:"#f1f5f9",minHeight:"100vh"}}>
      <SyncBar/>
      {showMonthPicker&&<MonthPicker/>}

      {/* Header */}
      <div style={{background:"linear-gradient(135deg,#3730a3,#6366f1)",padding:"16px 16px 0",marginTop:syncStatus!=="idle"?28:0}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
          <div>
            <div style={{color:"#e0e7ff",fontSize:11,fontWeight:600,letterSpacing:2,marginBottom:2}}>CONTENT LEAD TRACKER</div>
            <div style={{color:"#fff",fontSize:17,fontWeight:700}}>Rameshwar</div>
          </div>
          <button onClick={loadFromSheet} style={{background:"rgba(255,255,255,0.15)",border:"none",borderRadius:8,color:"#e0e7ff",padding:"6px 12px",fontSize:12,cursor:"pointer",fontWeight:600,marginTop:2}}>
            ⟳ Sync
          </button>
        </div>
        <div style={{display:"flex",gap:2,overflowX:"auto",marginTop:10}}>
          {[["today","🗓 Today"],["thisweek","📆 This Week"],["week","📋 Plan"],["monthly","📅 Monthly"]].map(([id,label])=>(
            <button key={id} onClick={()=>setTab(id)} style={{padding:"7px 13px",borderRadius:"8px 8px 0 0",border:"none",cursor:"pointer",whiteSpace:"nowrap",flexShrink:0,background:tab===id?"#fff":"rgba(255,255,255,0.15)",color:tab===id?"#3730a3":"#c7d2fe",fontWeight:600,fontSize:12}}>{label}</button>
          ))}
        </div>
      </div>

      <div style={{padding:14}}>

        {/* ══ TODAY ══ */}
        {tab==="today"&&(
          <div>
            <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
              <button onClick={()=>setViewDate(d=>nextWorkDay(d,-1))} style={{background:"#e2e8f0",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:15,color:"#475569"}}>‹</button>
              <div style={{flex:1,background:"#fff",borderRadius:8,border:"1px solid #e2e8f0",padding:"7px 10px",textAlign:"center"}}>
                <div style={{fontWeight:700,fontSize:14,color:"#1e293b"}}>{fmtHuman(viewDate)}</div>
                {!isToday&&<div style={{fontSize:11,color:"#6366f1",marginTop:1}}>{viewDate>todayActual?"Future":"Past"} · <span style={{cursor:"pointer",textDecoration:"underline"}} onClick={()=>setViewDate(todayActual)}>Back to Today</span></div>}
                {isToday&&<div style={{fontSize:11,color:"#22c55e",marginTop:1}}>Today</div>}
              </div>
              <button onClick={()=>setViewDate(d=>nextWorkDay(d,1))} style={{background:"#e2e8f0",border:"none",borderRadius:8,padding:"6px 12px",cursor:"pointer",fontWeight:700,fontSize:15,color:"#475569"}}>›</button>
            </div>
            <div style={{display:"flex",gap:8,marginBottom:12,marginTop:8}}>
              <button onClick={()=>{setShowUnplan(v=>!v);setShowPlanForm(false);setUnplanForm(EMPTY_UNPLAN(viewDate));}} style={{flex:1,background:"#f97316",color:"#fff",border:"none",borderRadius:8,padding:"7px",fontWeight:700,fontSize:12,cursor:"pointer"}}>+ Unplanned</button>
              <button onClick={()=>{setShowPlanForm(v=>!v);setShowUnplan(false);setPlanForm(EMPTY_PLAN(viewDate));setEditId(null);}} style={{flex:1,background:"#4f46e5",color:"#fff",border:"none",borderRadius:8,padding:"7px",fontWeight:700,fontSize:12,cursor:"pointer"}}>+ Plan Task</button>
            </div>
            {showUnplan&&<div style={card}><UnplanForm/></div>}
            {showPlanForm&&<div style={card}><PlanForm/></div>}
            {!isToday?(
              <div>
                {viewInProg.length>0&&<div style={card}><SecHeader icon="🔄" label="IN PROGRESS" count={viewInProg.length} color="#b45309" bg="#fef9c3"/>{viewInProg.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                {viewOnHold.length>0&&<div style={card}><SecHeader icon="⏸" label="ON HOLD" count={viewOnHold.length} color="#475569" bg="#f1f5f9"/>{viewOnHold.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                <div style={card}><SecHeader icon="📋" label="PLANNED" count={viewPlanned.length} color="#4f46e5" bg="#ede9fe"/>
                  {viewPlanned.length===0?<div style={{padding:18,textAlign:"center",color:"#94a3b8",fontSize:13}}>No planned tasks for {fmtHuman(viewDate)}.</div>:viewPlanned.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}
                </div>
                {viewDone.length>0&&<div style={card}><SecHeader icon="✅" label="COMPLETED" count={viewDone.length} color="#15803d" bg="#dcfce7"/>{viewDone.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                {viewCancel.length>0&&<div style={card}><SecHeader icon="🚫" label="CANCELLED" count={viewCancel.length} color="#b91c1c" bg="#fee2e2"/>{viewCancel.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                {viewDateTasks.length===0&&!showPlanForm&&!showUnplan&&<div style={{textAlign:"center",padding:40,color:"#94a3b8",fontSize:14}}>No tasks for {fmtHuman(viewDate)}.</div>}
              </div>
            ):(
              <div>
                {inProg.length>0&&<div style={card}><SecHeader icon="🔄" label="IN PROGRESS" count={inProg.length} color="#b45309" bg="#fef9c3"/>{inProg.map(t=><TaskCard key={t.id} t={t} showDate={true}/>)}</div>}
                {onHold.length>0&&<div style={card}><SecHeader icon="⏸" label="ON HOLD" count={onHold.length} color="#475569" bg="#f1f5f9"/>{onHold.map(t=><TaskCard key={t.id} t={t} showDate={true}/>)}</div>}
                <div style={card}><SecHeader icon="📋" label="PLANNED — PENDING" count={pendingAll.length} color="#4f46e5" bg="#ede9fe"/>
                  {pendingAll.length===0?<div style={{padding:18,textAlign:"center",color:"#94a3b8",fontSize:13}}>All caught up! No pending tasks.</div>:pendingAll.map(t=><TaskCard key={t.id} t={t} showDate={true}/>)}
                </div>
                {viewDone.length>0&&<div style={card}><SecHeader icon="✅" label="COMPLETED TODAY" count={viewDone.length} color="#15803d" bg="#dcfce7"/>{viewDone.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                {viewCancel.length>0&&<div style={card}><SecHeader icon="🚫" label="CANCELLED TODAY" count={viewCancel.length} color="#b91c1c" bg="#fee2e2"/>{viewCancel.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}</div>}
                <div style={{background:"#fff",borderRadius:10,padding:"10px 14px",display:"flex",gap:12,fontSize:12,boxShadow:"0 1px 3px rgba(0,0,0,0.06)",flexWrap:"wrap"}}>
                  <span>Pending: <b style={{color:"#4f46e5"}}>{incomplete.length}</b></span>
                  <span>In Prog: <b style={{color:"#b45309"}}>{inProg.length}</b></span>
                  <span>On Hold: <b style={{color:"#475569"}}>{onHold.length}</b></span>
                  <span>Done today: <b style={{color:"#15803d"}}>{viewDone.length}</b></span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══ THIS WEEK ══ */}
        {tab==="thisweek"&&(
          <div>
            <div style={{background:"linear-gradient(90deg,#0891b2,#38bdf8)",borderRadius:10,padding:"11px 16px",marginBottom:14}}>
              <div style={{color:"#e0f2fe",fontSize:11,fontWeight:600}}>THIS WEEK</div>
              <div style={{color:"#fff",fontSize:13,fontWeight:700,marginTop:2}}>{fmtHuman(thisWeekDates[0])} — {fmtHuman(thisWeekDates[thisWeekDates.length-1])}</div>
              <div style={{color:"#bae6fd",fontSize:12,marginTop:4,display:"flex",gap:16}}>
                <span>{thisWeekTasks.length} tasks</span>
                <span>Est <b style={{color:"#fff"}}>{fmt(thisWeekTasks.reduce((s,t)=>s+(parseFloat(t.estTime)||0),0))}h</b></span>
                <span>Actual <b style={{color:"#fff"}}>{fmt(thisWeekTasks.reduce((s,t)=>s+getElapsed(t),0))}h</b></span>
              </div>
            </div>
            <div style={{display:"flex",gap:5,marginBottom:14,overflowX:"auto"}}>
              {thisWeekDates.map(d=>{
                const dt=tasks.filter(t=>t.date===d),done=dt.filter(t=>t.status==="Completed").length,isT=d===todayActual;
                return <div key={d} onClick={()=>{setViewDate(d);setTab("today");}} style={{flex:1,minWidth:44,background:isT?"#4f46e5":"#fff",borderRadius:10,padding:"8px 4px",textAlign:"center",cursor:"pointer",border:`2px solid ${isT?"#4f46e5":"#e2e8f0"}`}}>
                  <div style={{fontSize:10,fontWeight:600,color:isT?"#c7d2fe":"#94a3b8"}}>{DAY_NAMES[new Date(d+"T12:00:00").getDay()]}</div>
                  <div style={{fontSize:14,fontWeight:700,color:isT?"#fff":"#1e293b",marginTop:2}}>{d.slice(8)}</div>
                  <div style={{fontSize:10,color:isT?"#a5b4fc":"#94a3b8",marginTop:2}}>{dt.length>0?`${done}/${dt.length}`:"—"}</div>
                </div>;
              })}
            </div>
            {thisWeekDates.map(d=>{
              const dt=tasks.filter(t=>t.date===d); if(!dt.length) return null;
              const isT=d===todayActual,est=dt.reduce((s,t)=>s+(parseFloat(t.estTime)||0),0),act=dt.reduce((s,t)=>s+getElapsed(t),0);
              return <div key={d} style={card}>
                <div style={{padding:"9px 14px",background:isT?"#ede9fe":"#f8fafc",borderBottom:"1px solid #e2e8f0",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <span style={{fontSize:12,fontWeight:700,color:isT?"#4f46e5":"#475569"}}>{fmtHuman(d)}{isT&&" 📍"}</span>
                  <div style={{display:"flex",gap:10,fontSize:11,color:"#94a3b8"}}><span>{dt.filter(t=>t.status==="Completed").length}/{dt.length}</span><span>{fmt(act)}h/{fmt(est)}h</span></div>
                </div>
                {["In Progress","On Hold","Planned","Completed","Cancelled"].map(s=>{
                  const st=dt.filter(t=>t.status===s); if(!st.length) return null;
                  const m=SM[s];
                  return <div key={s}>
                    <div style={{padding:"5px 14px",background:m.bg,fontSize:11,fontWeight:700,color:m.color,display:"flex",alignItems:"center",gap:5}}>
                      <span style={{width:6,height:6,borderRadius:"50%",background:m.dot,display:"inline-block"}}/>{s} ({st.length})
                    </div>
                    {st.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}
                  </div>;
                })}
              </div>;
            })}
            {thisWeekTasks.length===0&&<div style={{textAlign:"center",padding:40,color:"#94a3b8",fontSize:14}}>No tasks this week yet.<br/>Go to <b>Plan</b> tab to add tasks.</div>}
          </div>
        )}

        {/* ══ WEEK PLAN ══ */}
        {tab==="week"&&(
          <div>
            <MonthNav/>
            <div style={{display:"flex",gap:6,marginBottom:12,overflowX:"auto",paddingBottom:4}}>
              {weeks.map(w=><button key={w.num} onClick={()=>setActiveWeek(w.num)} style={{padding:"6px 14px",borderRadius:20,border:"none",cursor:"pointer",fontSize:12,fontWeight:600,whiteSpace:"nowrap",background:activeWeek===w.num?"#4f46e5":"#e2e8f0",color:activeWeek===w.num?"#fff":"#475569"}}>Week {w.num}</button>)}
            </div>
            {activeWInfo&&<div style={{background:"linear-gradient(90deg,#4f46e5,#818cf8)",borderRadius:10,padding:"11px 16px",marginBottom:12,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div><div style={{color:"#c7d2fe",fontSize:11,fontWeight:600}}>{activeWInfo.label}</div><div style={{color:"#fff",fontSize:12,marginTop:2}}>{activeWTasks.filter(t=>t.planned).length} planned · {activeWTasks.filter(t=>!t.planned).length} unplanned</div></div>
              <div style={{textAlign:"right",color:"#c7d2fe",fontSize:11}}><div>Est <b style={{color:"#fff"}}>{fmt(activeWTasks.reduce((s,t)=>s+(parseFloat(t.estTime)||0),0))}h</b></div><div>Actual <b style={{color:"#fff"}}>{fmt(activeWTasks.reduce((s,t)=>s+getElapsed(t),0))}h</b></div></div>
            </div>}
            <div style={{display:"flex",gap:8,marginBottom:12}}>
              <button onClick={()=>{setShowPlanForm(v=>!v);setShowUnplan(false);setEditId(null);setPlanForm(EMPTY_PLAN(activeWInfo?.dates[0]||nowISO()));}} style={{background:"#4f46e5",color:"#fff",border:"none",borderRadius:8,padding:"8px 16px",fontWeight:700,fontSize:13,cursor:"pointer"}}>+ Plan Task</button>
              <button onClick={()=>{setShowUnplan(v=>!v);setShowPlanForm(false);setUnplanForm(EMPTY_UNPLAN(activeWInfo?.dates[0]||nowISO()));}} style={{background:"#f97316",color:"#fff",border:"none",borderRadius:8,padding:"8px 16px",fontWeight:700,fontSize:13,cursor:"pointer"}}>+ Unplanned</button>
            </div>
            {showPlanForm&&<div style={card}><PlanForm/></div>}
            {showUnplan&&<div style={card}><UnplanForm/></div>}
            {activeWInfo?.dates.map(d=>{
              const dt=tasks.filter(t=>t.date===d); if(!dt.length) return null;
              const isT=d===todayActual;
              return <div key={d} style={card}>
                <div style={{padding:"8px 14px",background:isT?"#ede9fe":"#f8fafc",borderBottom:"1px solid #e2e8f0",fontSize:12,fontWeight:700,color:isT?"#4f46e5":"#475569",display:"flex",justifyContent:"space-between"}}>
                  <span>{fmtHuman(d)}{isT&&" 📍"}</span>
                  <span style={{color:"#94a3b8",fontWeight:400}}>{dt.length} · {fmt(dt.reduce((s,t)=>s+getElapsed(t),0))}h</span>
                </div>
                {dt.map(t=><TaskCard key={t.id} t={t} showDate={false}/>)}
              </div>;
            })}
            {activeWTasks.length===0&&!showPlanForm&&!showUnplan&&<div style={{textAlign:"center",padding:40,color:"#94a3b8",fontSize:14}}>No tasks this week yet.<br/>Click <b>+ Plan Task</b> to start.</div>}
          </div>
        )}

        {/* ══ MONTHLY ══ */}
        {tab==="monthly"&&(
          <div>
            <MonthNav/>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:14}}>
              {[{label:"Tasks",value:monthTasks.length,icon:"📋",color:"#4f46e5"},{label:"Est hrs",value:fmt(totalEst)+"h",icon:"⏱️",color:"#0891b2"},{label:"Actual",value:fmt(totalAct)+"h",icon:"✅",color:"#16a34a"}].map(c=>(
                <div key={c.label} style={{background:"#fff",borderRadius:10,padding:12,boxShadow:"0 1px 3px rgba(0,0,0,0.06)"}}>
                  <div style={{fontSize:20}}>{c.icon}</div><div style={{fontSize:19,fontWeight:800,color:c.color,marginTop:3}}>{c.value}</div>
                  <div style={{fontSize:10,color:"#94a3b8",fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>{c.label}</div>
                </div>
              ))}
            </div>
            <div style={{...card,padding:16}}>
              <div style={{fontWeight:700,color:"#1e293b",marginBottom:10,fontSize:13}}>By Status — {MONTH_NAMES[viewMonth]} {viewYear}</div>
              {STATUSES.map(s=>{const st=monthTasks.filter(t=>t.status===s),m=SM[s];return(
                <div key={s} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"7px 0",borderBottom:"1px solid #f1f5f9"}}>
                  <span style={{background:m.bg,color:m.color,borderRadius:5,padding:"2px 9px",fontSize:11,fontWeight:700,display:"flex",alignItems:"center",gap:5}}><span style={{width:6,height:6,borderRadius:"50%",background:m.dot,display:"inline-block"}}/>{s}</span>
                  <span style={{fontSize:12,color:"#64748b"}}>{st.length} · <b style={{color:m.color}}>{fmt(st.reduce((s,t)=>s+getElapsed(t),0))}h</b></span>
                </div>
              );})}
            </div>
            <div style={{...card,padding:16}}>
              <div style={{fontWeight:700,color:"#1e293b",marginBottom:10,fontSize:13}}>Planned vs Unplanned</div>
              {[{label:"Planned",f:t=>t.planned,color:"#4f46e5",bg:"#ede9fe"},{label:"Unplanned",f:t=>!t.planned,color:"#f97316",bg:"#fff7ed"}].map(r=>{const rt=monthTasks.filter(r.f);return(
                <div key={r.label} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"7px 0",borderBottom:"1px solid #f1f5f9"}}>
                  <span style={{background:r.bg,color:r.color,borderRadius:5,padding:"2px 9px",fontSize:12,fontWeight:700}}>{r.label}</span>
                  <span style={{fontSize:12,color:"#64748b"}}>{rt.length} · <b style={{color:r.color}}>{fmt(rt.reduce((s,t)=>s+getElapsed(t),0))}h</b></span>
                </div>
              );})}
            </div>
            <div style={{...card,padding:16}}>
              <div style={{fontWeight:700,color:"#1e293b",marginBottom:10,fontSize:13}}>Week Summary</div>
              {weeks.map(w=>{const wt=tasks.filter(t=>w.dates.includes(t.date)),est=wt.reduce((s,t)=>s+(parseFloat(t.estTime)||0),0),act=wt.reduce((s,t)=>s+getElapsed(t),0),pct=est>0?Math.min(100,(act/est)*100):0;return(
                <div key={w.num} style={{marginBottom:10}}>
                  <div style={{display:"flex",justifyContent:"space-between",marginBottom:3,fontSize:12}}>
                    <span style={{fontWeight:600,color:"#1e293b"}}>{w.label}</span>
                    <span style={{color:"#94a3b8"}}>{wt.filter(t=>t.status==="Completed").length}/{wt.length} · {fmt(act)}h/{fmt(est)}h</span>
                  </div>
                  <div style={{background:"#f1f5f9",borderRadius:6,height:7}}><div style={{height:"100%",borderRadius:6,background:pct>100?"#ef4444":"linear-gradient(90deg,#4f46e5,#818cf8)",width:`${pct}%`,transition:"width 0.3s"}}/></div>
                </div>
              );})}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
