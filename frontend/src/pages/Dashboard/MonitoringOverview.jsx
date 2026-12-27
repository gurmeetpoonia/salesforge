import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { api, unwrap } from "@/lib/api";

const panel = "min-w-0 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
const badge = { INFO: "bg-emerald-800 text-emerald-200", ERROR: "bg-red-900 text-red-200", WARN: "bg-amber-800 text-amber-200" };
const clock = (v) => new Date(v).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const TABS = { ms: "Response Time (ms)", rate: "Error Rate (%)", requests: "Requests" };

function Head({ title, to, link = "View All →" }) {
  return (
    <div className="mb-3 flex justify-between">
      <h2 className="font-semibold">{title}</h2>
      {to && <Link to={to} className="text-sm text-teal-700 dark:text-teal-300">{link}</Link>}
    </div>
  );
}

export default function MonitoringOverview() {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("ms");

  const load = useCallback(async () => {
    try {
      const [s, errors, logs, health] = await Promise.all(["summary", "errors", "logs", "health"].map((p) => unwrap(api.get(`/monitoring/${p}`))));
      setD({ s, errors, logs, health }); setError("");
    } catch (e) { setError(e.message || "Monitoring data could not be loaded."); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);

  if (!d) return <div className="min-h-screen bg-gray-50 p-6 text-slate-700 dark:bg-gray-950 dark:text-slate-300">{error || "Loading…"}</div>;
  const { s, errors, logs, health } = d;
  const series = [...s.series].sort((a, b) => a.hour.localeCompare(b.hour)).map((h) => ({ ...h, rate: +((h.errors / h.requests) * 100).toFixed(2) }));
  const show = (v, unit) => (v === null ? "No data" : `${v}${unit}`);
  const allOk = health.every((c) => c.status === "Healthy" || c.status === "Configured");
  const cards = [
    ["API Response Time", show(s.responseMs, " ms"), "ms", "#00968f", "border-t-4 border-t-teal-500"],
    ["Error Rate", show(s.errorRate, "%"), "rate", "#e76937", "border-t-4 border-t-orange-500"],
    ["Success Rate", show(s.successRate, "%"), "requests", "#00968f", "border-t-4 border-t-teal-500"],
    ["Failed Jobs", show(s.failedJobs, ""), null, "#e76937", "border-t-4 border-t-orange-500"],
  ];
  const resolve = async (id) => { await unwrap(api.patch(`/monitoring/errors/${id}`)); load(); };

  return (
    <div className="min-h-screen space-y-4 bg-gray-50 p-4 text-slate-900 dark:bg-gray-950 dark:text-slate-100 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">🛡️ Error Handling &amp; Observability</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">Monitor your application health, track errors and ensure smooth performance.</p>
        </div>
        <div className="flex gap-2 text-sm">
          <span className={panel}>{allOk ? "🟢 All Systems Operational" : "🟠 Check System Health"}</span>
          <span className={panel}>📅 Last 24 Hours</span>
        </div>
      </header>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value, key, color, bg]) => (
          <div key={label} className={`${bg} overflow-hidden rounded-2xl border-x border-b border-x-slate-100 border-b-slate-100 bg-white shadow-sm dark:border-x-slate-800 dark:border-b-slate-800 dark:bg-slate-900`}>
            <div className="px-4 pt-3"><p className="text-sm font-medium">{label}</p><p className="text-2xl font-bold">{value}</p></div>
            <div className="h-10">
              {key && <ResponsiveContainer width="100%" height="100%"><AreaChart data={series}><Area type="monotone" dataKey={key} stroke={color} fill={`${color}33`} /></AreaChart></ResponsiveContainer>}
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={panel}>
          <Head title="Performance Overview" />
          <div className="mb-3 flex flex-wrap gap-4 text-sm">
            {Object.entries(TABS).map(([k, v]) => <button key={k} onClick={() => setTab(k)} className={`border-b-2 pb-1 ${tab === k ? "border-teal-500 text-teal-700 dark:text-teal-300" : "border-transparent text-slate-600 dark:text-slate-400"}`}>{v}</button>)}
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={series}>
              <CartesianGrid vertical={false} stroke="#94a3b833" />
              <XAxis dataKey="hour" tickFormatter={clock} tick={{ fontSize: 11 }} />
              <YAxis width={40} tick={{ fontSize: 11 }} />
              <Tooltip labelFormatter={clock} />
              <Area type="monotone" dataKey={tab} name={TABS[tab]} stroke="#00968f" fill="#00b5ad33" dot />
            </AreaChart>
          </ResponsiveContainer>
        </section>

        <section className={panel}>
          <Head title="❗ Recent Errors" to="/monitoring/errors" />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-slate-600 dark:text-slate-400"><tr><th className="py-1">Time</th><th>Type</th><th>Message</th><th>Status</th></tr></thead>
              <tbody>
                {errors.slice(0, 5).map((e) => (
                  <tr key={e.id} className="border-t border-slate-200 dark:border-slate-700/50">
                    <td className="whitespace-nowrap py-2 pr-2 !text-slate-800 dark:!text-slate-200">{clock(e.at)}</td>
                    <td className="pr-2"><span className={`rounded px-2 py-0.5 text-xs ${badge[e.level]}`}>{e.path.startsWith("/api/auth") ? "Auth" : "API"}</span></td>
                    <td className="pr-2 !text-slate-800 dark:!text-slate-200">{e.message || `${e.status} ${e.path}`}</td>
                    <td><button onClick={() => resolve(e.id)} className={`rounded-full px-2 text-xs ${e.resolved ? "bg-emerald-400 text-emerald-950" : "bg-amber-400 text-amber-950"}`}>{e.resolved ? "Resolved" : "Open"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!errors.length && <p className="text-sm text-slate-600 dark:text-slate-400">No errors recorded.</p>}
        </section>

        <section className={panel}>
          <Head title="💚 System Health" to="/monitoring/health" link="View Details →" />
          <div className="grid gap-3 sm:grid-cols-2">
            {health.map((c, i) => (
              <div key={c.name} className="rounded-lg bg-slate-50 p-3 text-slate-900 dark:bg-slate-800 dark:text-slate-100">
                <p className="font-semibold">{["🐘", "🧱", "⚙️", "✉️"][i]} {c.name}</p>
                <p className="text-sm">{c.status} {c.status === "Healthy" || c.status === "Configured" ? "🟢" : "🔴"}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={panel}>
          <Head title="📄 Logs" to="/monitoring/logs" />
          <ul className="space-y-2 font-mono text-xs">
            {logs.slice(0, 5).map((l, i) => (
              <li key={i} className="flex gap-2">
                <span className={`w-12 shrink-0 rounded text-center ${badge[l.level]}`}>{l.level}</span>
                <span className="shrink-0 text-slate-600 dark:text-slate-400">{clock(l.at)}</span>
                <span className="truncate">{l.user}: {l.action} {l.details}</span>
              </li>
            ))}
          </ul>
          {!logs.length && <p className="text-sm text-slate-600 dark:text-slate-400">No activity recorded yet.</p>}
        </section>
      </div>
      <Link to="/monitoring/replies" className="inline-block text-sm text-teal-700 dark:text-teal-300">Message reply status →</Link>
    </div>
  );
}
