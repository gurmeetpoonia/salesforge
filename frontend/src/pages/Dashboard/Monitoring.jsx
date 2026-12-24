import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ShieldCheck, RefreshCw, Server, TriangleAlert, CircleCheck, Layers, ChartColumn, HeartPulse, ScrollText, Database, Cpu, Mail, Inbox } from "lucide-react";
import { api, unwrap } from "../../lib/api";
import "./Monitoring.css";

const pages = ["Overview", "Logs", "Error Tracking", "Health Check", "Performance", "Messages"];
const clock = date => new Date(date).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", second:"2-digit"});
const metrics = ["API response", "Error rate", "Uptime", "Failed runs"];
const units = ["ms", "%", "min", "runs"];
const icons = [Server, TriangleAlert, CircleCheck, Layers];
const colors = ["#3777ec", "#d44764", "#0b9372", "#7850db"];
const panels = [["PostgreSQL","database",Database],["Redis","redis",Layers],["Workers","workers",Cpu],["Email provider","email",Mail]];
const status = s => <span className="sfm-pill" data-state={String(s).toLowerCase()}>{s}</span>;

// Isolated examples for layout review. Never persisted or merged with live responses.
function example() {
  const at = i => Date.now() - i*60000;
  const history = [210,238,222,264,302,285,310,253,244,290,275,220,204,260,285,310,302,362,400,337,310,222,218,275,250,302,287]
    .map((ms,i) => ({at:at(26-i), values:[ms, +(ms/360).toFixed(2), 432+i, i<12?2:3]}));
  return {history, data:{uptime:458*60, ms:287, stats:{failed:3,total:375,rate:"0.8%"},
    logs:["Campaign completed","Email delivery failed","Retry scheduled","Lead enrichment finished","API timeout"].map((action,i)=>({
      action, createdAt:at(i+1), actor:["Sam","Lee","Alex"][i%3], level:["INFO","ERROR","WARN","INFO","ERROR"][i],entityType:i%2?"Email":"Campaign",source:"Example"})),
    failures:[], mail:["Replied","Waiting","Bounced"].map((s,i)=>({id:i+1,status:s,recipient:"lead"+i+"@example.org",createdAt:at(i+1)}))},
    errors:["Database connection failed","Email provider rejected send","API timeout","Slow query","Expired session"].map((message,i)=>[clock(at(i+1)),["DB","Job","API","DB","Auth"][i],message,i===3?"Investigating":"Resolved"]),
    health:Object.fromEntries(panels.map(([,k])=>[k,{status:"Healthy"}]))};
}

function Plot({series, index, small=false}) {
  const points = series.map(p=>p.values[index]).filter(Number.isFinite);
  if (!points.length) return small ? null : <p className="sfm-empty">No measurements available yet.</p>;
  const max = Math.max(...points,1), min = Math.min(...points);
  const low = Math.max(0,min-(max-min)*0.2);
  const xy = points.map((v,i)=>[points.length===1?50:i*100/(points.length-1),max===low?50:85-70*(v-low)/(max-low||1)]);
  const path = xy.map(pair=>pair.join(",")).join(" ");
  const [x,y] = xy.at(-1);
  const id = "sfm-"+index+(small?"mini":"full");
  return <div className={small?"sfm-spark":"sfm-plot"}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={metrics[index]+" trend, latest "+points.at(-1)+" "+units[index]}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor={colors[index]} stopOpacity=".5"/><stop offset="100%" stopColor={colors[index]} stopOpacity=".02"/>
      </linearGradient></defs>
      {points.length>1 && <polygon points={"0,100 "+path+" 100,100"} fill={"url(#"+id+")"}/>}
      <polyline points={path} stroke={colors[index]} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
    </svg>
    <i style={{left:x+"%", top:y+"%", background:colors[index]}}/>
    {!small && <><b>{points.at(-1)} {units[index]}</b><footer>{points.length===1?"First sample · next check in 30s":points.length+" samples · "+clock(series[0].at)+" – "+clock(series.at(-1).at)}</footer></>}
  </div>;
}

function Grid({head,rows,empty}) {
  if (!rows?.length) return <p className="sfm-empty">{empty}</p>;
  return <div className="sfm-scroll"><table><thead><tr>{head.map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody></table></div>;
}

export default function Monitoring({ organizationOnly = false }) {
  const [params,setParams] = useSearchParams();
  const page = pages.includes(params.get("view")) ? params.get("view") : pages[0];
  const [sample,setSample] = useState(false);
  const [live,setLive] = useState({history:[]});
  const [busy,setBusy] = useState(false);
  const [revision,refresh] = useState(0);
  const [metric,setMetric] = useState(0);
  const [query,setQuery] = useState("");
  useEffect(()=>{
    if (sample) return;
    let stopped=false, timer;
    const controller=new AbortController();
    async function update(){
      setBusy(true);
      const get = async path => unwrap(api.get(path,{signal:controller.signal,timeout:10000}));
      const start=performance.now();
      const [a,b]=await Promise.allSettled([
        get(organizationOnly ? "/admin/organization-monitoring" : "/admin/monitoring").then(body=>({...body,ms:Math.round(performance.now()-start)})),
        get(organizationOnly ? "/admin/organization-health" : "/admin/monitoring-health")
      ]);
      if(stopped) return;
      const data=a.value, at=Date.now();
      const values=[data?.ms,parseFloat(data?.stats?.rate),Math.floor(data?.uptime/60),data?.stats?.failed];
      setLive(prev=>({data,health:b.value,healthError:b.status==="rejected",code:a.reason?.response?.status,at,history:data?[...prev.history,{at,values}].slice(-120):prev.history}));
      setBusy(false);
      timer=setTimeout(update,30000);
    }
    update();
    return ()=>{stopped=true;clearTimeout(timer);controller.abort();};
  },[revision,sample,organizationOnly]);
  const current=sample?example():live;
  const {data,health,history}=current;
  const overview=page==="Overview";
  const show=name=>overview||page===name;
  const stats=data?.stats;
  const values=[data && data.ms+" ms",stats?.rate,data && Math.floor(data.uptime/3600)+"h "+Math.floor(data.uptime/60)%60+"m",stats?.failed];
  const logs=data?.logs||[];
  const errors=current.errors || [
    ...(data?.failures||[]).map(f=>[f.startedAt,"Workflow","Run #"+f.id+" · "+f.entityType+" · "+f.status,"Unknown"]),
    ...logs.filter(l=>l.level==="ERROR").map(l=>[l.createdAt,l.entityType,l.action,"Unknown"])
  ].sort((a,b)=>new Date(b[0])-new Date(a[0])).map(([t,...rest])=>[clock(t),...rest]);
  const title=(Icon,name,target)=> <header><Icon size={18}/><h3>{name}</h3>
    {overview && <button onClick={()=>setParams({view:target})}>View all →</button>}</header>;
  return <div className="sfm">
    <div className="sfm-top"><ShieldCheck size={38}/><div><h1>Error Handling &amp; Observability</h1>
      <p>{sample?"Sample data · preview only":live.at?"Last check "+clock(live.at)+" · Auto-refresh every 30s":"Connecting to SalesForge…"}</p></div>
      <button aria-pressed={sample} onClick={()=>setSample(!sample)}>{sample?"Return to live":"Preview sample data"}</button>
      {!sample && <button aria-label="Refresh" disabled={busy} onClick={()=>refresh(n=>n+1)}><RefreshCw size={16}/></button>}
    </div>
    <nav>{pages.map(p=><button key={p} aria-pressed={p===page} onClick={()=>setParams({view:p})}>{p}</button>)}</nav>
    {sample && <div className="sfm-note">DEMO · All values below are examples. No database records are changed.</div>}
    {!sample && live.at && !data && <div className="sfm-note" role="alert">{organizationOnly ? "Organization monitoring unavailable. Check your active organization and owner permissions." : "Monitoring API unavailable. Check your admin session and backend logs."} {live.code && "HTTP " + live.code}</div>}
    {organizationOnly && !sample && <p>Organization view · Audit logs, workflows and messages are limited to your workspace. Service checks show status only.</p>}
    {!!data?.missing?.length && <div className="sfm-note">Missing sources · {data.missing.join(", ")}</div>}
    {show("Performance") && <div className="sfm-cards">{["API Response Time","Workflow Error Rate","API Uptime","Failed Workflows"].map((name,i)=>{
      const Icon=icons[i];
      return <button key={name} onClick={()=>setMetric(i)} style={{"--ink":colors[i]}}>
        <Icon size={24}/><div>{name}<strong>{values[i]??"—"}</strong><small>{["Monitoring request","Last 24 hours","Since restart","Last 24 hours"][i]}</small></div>
        <Plot series={history} index={i} small/>
      </button>;
    })}</div>}
    <div className={"sfm-grid"+(overview?"":" sfm-single")}>
      {show("Performance") && <article>{title(ChartColumn,"Performance Overview","Performance")}
        <nav>{metrics.map((m,i)=><button key={m} aria-pressed={i===metric} onClick={()=>setMetric(i)}>{m}</button>)}</nav>
        <Plot series={history} index={metric}/>
        {!overview && <p>Session samples only. Error rate counts failed workflows among classified runs started in 24 hours. Classified runs — {stats?.total??"unavailable"}.</p>}
      </article>}
      {show("Error Tracking") && <article>{title(TriangleAlert,"Recent Errors","Error Tracking")}
        {data && !data.failures && <p>Workflow data unavailable.</p>}
        <Grid head={["Time","Type","Message","Resolution"]} rows={(overview?errors.slice(0,5):errors).map(([t,k,m,s])=>[t,k,m,status(s)])}
          empty={data?"No errors in the available records.":"Waiting for monitoring data."}/>
        {!overview && !sample && <p>Resolution is unknown when the source has no resolution field.</p>}
      </article>}
      {show("Health Check") && <article>{title(HeartPulse,"System Health","Health Check")}
        <div className="sfm-health">{panels.map(([name,key,Icon])=>{
          const component = health?.[key];
          const state = component?.status || (health ? "Unknown" : live.healthError ? "Unavailable" : "Checking…");
          return <div key={key}><Icon size={24}/><div>{name}<small data-state={state.toLowerCase()}>● {state}{Number.isFinite(component?.latencyMs) ? " · "+component.latencyMs+" ms" : ""}</small></div></div>;
        })}</div>
        {!sample && live.healthError && <p role="alert">Health request failed. Component status could not be verified.</p>}
        {!sample && <p>PostgreSQL query · Redis ping · Find Leads worker · SMTP verification cached for up to 5 minutes. No email is sent.</p>}
        {!sample && health?.workers?.status === "Unknown" && <p>The Find Leads module does not expose a worker or queue for inspection.</p>}
      </article>}
      {show("Logs") && <article>{title(ScrollText,"Logs","Logs")}
        {!overview && <input aria-label="Filter logs" placeholder="Employee, action, severity…" value={query} onChange={e=>setQuery(e.target.value)}/>}
        <Grid head={overview?["Level","Time","Activity"]:["Level","Date & time","Employee","Action","Entity","Source"]}
          rows={overview?logs.slice(0,5).map(l=>[status(l.level),clock(l.createdAt),l.actor+" · "+l.action]):
            logs.filter(l=>[l.actor,l.action,l.level,l.entityType].join(" ").toLowerCase().includes(query.toLowerCase())).map(l=>[status(l.level),new Date(l.createdAt).toLocaleString(),l.actor,l.action,l.entityType,l.source])}
          empty={data?"No matching activity in recent logs.":"Waiting for logs."}/>
      </article>}
      {show("Messages") && <article className="sfm-wide">{title(Inbox,"Message Status","Messages")}
        <div className="sfm-counts">{["Replied","Waiting","Bounced","Unlinked"].map(s=><span key={s}>{s} <b>{data?.mail?.filter(m=>m.status===s).length??"—"}</b></span>)}</div>
        {!overview && <Grid head={["Sent","Event","Recipient","Status"]} rows={data?.mail?.map(m=>[new Date(m.createdAt).toLocaleString(),m.id,m.recipient,status(m.status)])} empty={data?.mail?"No sent messages recorded.":"Message data unavailable."}/>}
        <p>Latest 50 sends · Waiting means no matching reply or bounce. Unlinked means no tracking ID.</p>
      </article>}
    </div>
  </div>;
}
