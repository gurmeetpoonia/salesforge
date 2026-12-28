import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { api, unwrap } from "../../lib/api";

// API Performance view: request time, error rate and recent API errors for the
// active organization. Data comes from an in-memory log of this backend instance,
// so it restarts empty and only covers requests since the last deploy.
const panel = "min-w-0 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
const clock = (v) => new Date(v).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const TABS = { ms: "Response Time (ms)", rate: "Error Rate (%)", requests: "Requests" };
const show = (v, unit) => (v === null || v === undefined ? "No data" : `${v}${unit}`);
const levelClass = { ERROR: "bg-red-900 text-red-200", WARN: "bg-amber-800 text-amber-200" };

export default function ApiPerformance() {
  const [summary, setSummary] = useState(null);
  const [errors, setErrors] = useState([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("ms");

  const load = useCallback(async () => {
    try {
      const [s, e] = await Promise.all([
        unwrap(api.get("/monitoring/summary")),
        unwrap(api.get("/monitoring/errors")),
      ]);
      setSummary(s);
      setErrors(Array.isArray(e) ? e : []);
      setError("");
    } catch (err) {
      setError(err.message || "API performance data could not be loaded.");
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const toggle = async (id) => {
    try {
      await unwrap(api.patch(`/monitoring/errors/${id}`));
      load();
    } catch (err) {
      setError(err.message || "Could not update the error.");
    }
  };

  if (!summary) {
    return (
      <div className="p-6 text-slate-700 dark:text-slate-300">
        {error ? <p role="alert" className="text-red-600">{error}</p> : "Loading…"}
      </div>
    );
  }

  const cards = [
    ["API Response Time", show(summary.responseMs, " ms")],
    ["Error Rate", show(summary.errorRate, "%")],
    ["Success Rate", show(summary.successRate, "%")],
    ["Requests (24h)", String(summary.requests)],
  ];

  return (
    <div className="space-y-4 p-4 text-slate-900 dark:text-slate-100 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">API Performance</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Last 24 hours for your organization. Counted since the server last started.
          </p>
        </div>
        <Link to="/monitoring" className="text-sm text-teal-700 dark:text-teal-300">← Monitoring overview</Link>
      </header>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value]) => (
          <div key={label} className={panel}>
            <p className="text-sm font-medium">{label}</p>
            <p className="text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <section className={panel}>
        <div className="mb-3 flex flex-wrap gap-4 text-sm">
          {Object.entries(TABS).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`border-b-2 pb-1 ${tab === key ? "border-teal-500 text-teal-700 dark:text-teal-300" : "border-transparent text-slate-600 dark:text-slate-400"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {summary.series.length ? (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={summary.series}>
              <CartesianGrid vertical={false} stroke="#94a3b833" />
              <XAxis dataKey="hour" tickFormatter={clock} tick={{ fontSize: 11 }} />
              <YAxis width={40} tick={{ fontSize: 11 }} />
              <Tooltip labelFormatter={clock} />
              <Area type="monotone" dataKey={tab} name={TABS[tab]} stroke="#00968f" fill="#00b5ad33" dot />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-400">No requests recorded yet.</p>
        )}
      </section>

      <section className={panel}>
        <h2 className="mb-3 font-semibold">Recent API errors</h2>
        {errors.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-slate-600 dark:text-slate-400">
                <tr><th className="py-1">Time</th><th>Level</th><th>Request</th><th>Message</th><th>Status</th></tr>
              </thead>
              <tbody>
                {errors.slice(0, 50).map((e) => (
                  <tr key={e.id} className="border-t border-slate-200 dark:border-slate-700/50">
                    <td className="whitespace-nowrap py-2 pr-2">{clock(e.at)}</td>
                    <td className="pr-2"><span className={`rounded px-2 py-0.5 text-xs ${levelClass[e.level] || ""}`}>{e.level}</span></td>
                    <td className="pr-2">{e.method} {e.path}</td>
                    <td className="pr-2">{e.message || `HTTP ${e.status}`}</td>
                    <td>
                      <button type="button" onClick={() => toggle(e.id)} className="underline">
                        {e.resolved ? "Resolved" : "Mark resolved"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-400">No API errors recorded since the server started.</p>
        )}
      </section>
    </div>
  );
}
