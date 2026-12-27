import { useCallback, useEffect, useState } from "react";
import { NavLink, useParams } from "react-router-dom";
import MonitoringOverview from "./MonitoringOverview";
import { api, unwrap } from "@/lib/api";

const VIEWS = { logs: "Logs", errors: "Error Tracking", health: "Health Check", performance: "Performance", replies: "Message Status" };
const box = "rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900";
const time = (v) => new Date(v).toLocaleString();
const tone = (v) => /ERROR|Down|Bounced/.test(v) ? "text-red-600" : /WARN|Waiting|No |Not /.test(v) ? "text-amber-600" : "text-emerald-600";

function Table({ head, rows, empty }) {
  if (!rows.length) return <p className={`${box} text-sm text-slate-500`}>{empty}</p>;
  return (
    <div className={`${box} overflow-x-auto`}>
      <table className="w-full text-left text-sm">
        <thead><tr>{head.map((h) => <th key={h} className="p-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-slate-100 dark:border-slate-800">{r.map((c, j) => <td key={j} className="p-2">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
const Badge = ({ v }) => <span className={`font-semibold ${tone(v)}`}>{v}</span>;

export default function Monitoring() {
  const { view = "performance" } = useParams();
  const [state, setState] = useState({});
  const [error, setError] = useState("");
  const path = view === "performance" ? "summary" : view;

  const load = useCallback(async () => {
    if (path === "summary") return;
    try {
      const data = await unwrap(api.get(`/monitoring/${path}`));
      setState({ path, data }); setError("");
    } catch (e) { setError(e.message || "Monitoring data could not be loaded."); }
  }, [path]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  const d = state.path === path ? state.data : null;
  const toggle = async (id) => { await unwrap(api.patch(`/monitoring/errors/${id}`)); load(); };
  let body = <p className="text-sm text-slate-500">Loading…</p>;

  if (d && path === "logs") body = <Table empty="No activity recorded yet." head={["Time", "Level", "Employee", "Action", "Details"]} rows={d.map((l) => [time(l.at), <Badge v={l.level} />, l.user, l.action, l.details])} />;
  if (d && path === "errors") body = <Table empty="No errors since the server started." head={["Time", "Level", "Request", "Message", "Status"]} rows={d.map((e) => [time(e.at), <Badge v={e.level} />, `${e.method} ${e.path}`, e.message || `HTTP ${e.status}`, <button className="underline" onClick={() => toggle(e.id)}>{e.resolved ? "Resolved" : "Mark resolved"}</button>])} />;
  if (d && path === "health") body = <Table empty="No components." head={["Component", "Status", "Check time"]} rows={d.map((c) => [c.name, <Badge v={c.status} />, c.ms === null ? "—" : `${c.ms} ms`])} />;
  if (d && path === "replies") body = (
    <>
      <div className="grid grid-cols-3 gap-3">{["Replied", "Waiting", "Bounced"].map((s) => <div key={s} className={box}><Badge v={s} /><p className="text-2xl font-bold">{d.filter((m) => m.status === s).length}</p></div>)}</div>
      <Table empty="No email events yet." head={["Recipient", "Subject", "Last event", "Status"]} rows={d.map((m) => [m.recipient, m.subject || "—", time(m.at), <Badge v={m.status} />])} />
    </>
  );
  if (view === "performance") return <MonitoringOverview />;

  return (
    <div className="space-y-4 p-6 text-slate-900 dark:text-white">
      <h1 className="text-2xl font-bold">Monitoring: {VIEWS[view]}</h1>
      <nav className="flex flex-wrap gap-2">{Object.entries(VIEWS).map(([k, v]) => <NavLink key={k} to={`/monitoring/${k}`} className={`rounded-lg px-3 py-1.5 text-sm ${k === view ? "bg-teal-700 text-white" : "bg-slate-100 dark:bg-slate-800"}`}>{v}</NavLink>)}</nav>
      {error ? <p role="alert" className={`${box} text-red-600`}>{error}</p> : body}
    </div>
  );
}
