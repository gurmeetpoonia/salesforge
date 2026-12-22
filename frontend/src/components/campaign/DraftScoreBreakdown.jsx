import React from "react";

// Shows WHY a draft got its score: the verdict, the fixes that cost the most, and points per area.
// Pass the object returned by scoreDraftMail().
export default function DraftScoreBreakdown({ result }) {
  if (!result || !Array.isArray(result.breakdown) || result.breakdown.length === 0) return null;
  const rows = result.breakdown.filter((b) => b.max > 0);
  const penalty = result.breakdown.find((b) => b.key === "penalties");
  const cap = result.breakdown.find((b) => b.key === "cap");

  return (
    <details
      className="mt-3 rounded-xl border border-slate-200/70 bg-white/50 p-2.5 text-[11px] dark:border-white/10 dark:bg-white/[0.03]"
      onClick={(e) => e.stopPropagation()}
    >
      <summary className="cursor-pointer select-none font-semibold text-slate-700 dark:text-slate-200">
        Brutal review · {result.verdict}
      </summary>

      {result.fixes?.length > 0 && (
        <div className="mt-2">
          <p className="font-semibold text-rose-700 dark:text-rose-300">Fix first</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-slate-600 dark:text-slate-300">
            {result.fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-2 space-y-1.5">
        {rows.map((b) => {
          const pct = Math.max(0, Math.min(100, (b.points / b.max) * 100));
          return (
            <div key={b.key}>
              <div className="flex justify-between text-slate-600 dark:text-slate-300">
                <span>{b.label}</span>
                <span className="tabular-nums">
                  {b.points}/{b.max}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                <div
                  className={
                    "h-full rounded-full " +
                    (pct >= 75 ? "bg-emerald-500" : pct >= 45 ? "bg-amber-500" : "bg-rose-500")
                  }
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {penalty && (
        <p className="mt-2 text-rose-700 dark:text-rose-300">Penalties: {penalty.points} points</p>
      )}
      {cap && <p className="mt-1 text-amber-700 dark:text-amber-300">{cap.label}</p>}
    </details>
  );
}
