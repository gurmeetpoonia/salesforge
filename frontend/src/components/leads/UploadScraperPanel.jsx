// "Upload Excel / Run Scraper": upload a lead file, run the scraper pipeline through the backend,
// show live progress and the qualified / rejected results. Every number comes from the server.
import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Upload, X, Play, FileSpreadsheet, CheckCircle2, XCircle, Copy, Phone, AlertTriangle } from "lucide-react";
import { leadService } from "@/services";
import { UptoButton as Button } from "@/components/UI/UptoHooks";

const POLL_MS = 1500;
const MAX_WAIT_MS = 5 * 60 * 1000;
const MAX_BYTES = 5 * 1024 * 1024;
const EXT = /\.(xlsx|xls|csv)$/i;
const PAGE = 100;

const TABS = [
  { key: "qualified", label: "Qualified", icon: CheckCircle2 },
  { key: "rejected", label: "Rejected", icon: XCircle },
  { key: "duplicate", label: "Duplicates", icon: Copy },
  { key: "phone_only", label: "Phone only", icon: Phone },
];

const STATUS_TEXT = {
  idle: "Choose a file to start",
  uploading: "Uploading file to the scraper…",
  queued: "Queued…",
  processing: "Validating and scoring leads…",
  done: "Finished",
  error: "Failed",
};

export default function UploadScraperPanel({ darkMode, onClose, onSaved }) {
  const [file, setFile] = useState(null);
  const [selected, setSelected] = useState([]); // excel row numbers ticked in the Qualified table
  const [savedRows, setSavedRows] = useState([]);
  const [phase, setPhase] = useState("idle"); // idle | uploading | queued | processing | done | error
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(null);
  const [tab, setTab] = useState("qualified");
  const [shown, setShown] = useState(PAGE);
  const timer = useRef(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const card = darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100";
  const heading = darkMode ? "text-white" : "text-slate-900";
  const subtext = darkMode ? "text-slate-400" : "text-slate-500";
  const tile = darkMode ? "bg-slate-800 border-slate-700" : "bg-slate-50 border-slate-200";
  const divider = darkMode ? "border-slate-800" : "border-slate-200";

  const pick = (f) => {
    setError("");
    if (!f) return;
    if (!EXT.test(f.name)) return setError("Unsupported file type. Upload a .xlsx, .xls or .csv file.");
    if (!f.size) return setError("The file is empty.");
    if (f.size > MAX_BYTES) return setError("The file is larger than 5 MB.");
    setFile(f);
    setJob(null);
    setSaved(null);
    setPhase("idle");
  };

  const fail = (msg) => {
    setError(msg);
    setPhase("error");
  };

  const save = async (jobId, rowNumbers) => {
    setSaving(true);
    try {
      const r = await leadService.ingestSave(jobId, rowNumbers);
      if (!alive.current) return;
      setSavedRows(r.savedRows || []);
      setSelected([]);
      setSaved((prev) => ({
        created: (prev?.created || 0) + r.created,
        skipped: [...(prev?.skipped || []), ...(r.skipped || [])],
        failed: [...(prev?.failed || []), ...(r.failed || [])],
      }));
      if (r.created) toast.success(`${r.created} lead${r.created === 1 ? "" : "s"} added to My Leads`);
      else toast.info("No new leads were added");
      onSaved?.();
    } catch (err) {
      toast.error(err.message || "Could not save the leads");
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const poll = (jobId, startedAt, failures = 0) => {
    timer.current = setTimeout(async () => {
      if (!alive.current) return;
      if (Date.now() - startedAt > MAX_WAIT_MS) return fail("Processing is taking too long. Try a smaller file.");
      try {
        const s = await leadService.ingestStatus(jobId);
        if (!alive.current) return;
        setJob(s);
        if (s.status === "error") return fail(s.error || "Processing failed");
        if (s.status === "done") {
          setPhase("done");
          setTab(s.summary?.qualified ? "qualified" : s.summary?.rejected ? "rejected" : s.summary?.duplicates ? "duplicate" : "phone_only");
          setSavedRows(s.savedRows || []);
          return;
        }
        setPhase(s.status === "queued" ? "queued" : "processing");
        poll(jobId, startedAt, 0);
      } catch (err) {
        if (!alive.current) return;
        // The job is gone or the scraper is down: stop. Network blips are retried a few times.
        // unwrap() only keeps the message, so recognise the server's "stop" errors by text.
        if (/scraper|not found|restarted/i.test(err.message || "") || failures >= 3)
          return fail(err.message || "Lost connection to the server");
        poll(jobId, startedAt, failures + 1);
      }
    }, POLL_MS);
  };

  const run = async () => {
    if (!file) return setError("Choose a file first.");
    setError("");
    setSaved(null);
    setSavedRows([]);
    setSelected([]);
    setJob(null);
    setPhase("uploading");
    try {
      const { jobId } = await leadService.ingestStart(file);
      if (!alive.current) return;
      setPhase("queued");
      poll(jobId, Date.now());
    } catch (err) {
      fail(err.message || "Upload failed");
    }
  };

  const busy = ["uploading", "queued", "processing"].includes(phase);
  const sum = job?.summary;
  const pct = job?.total ? Math.min(100, Math.round((job.processed / job.total) * 100)) : phase === "uploading" ? 5 : 0;
  const rows = (job?.rows || []).filter((r) => r.status === tab);
  const addable = (job?.rows || []).filter((r) => r.status === "qualified" && !savedRows.includes(r.row));
  const toggleRow = (n) => setSelected((cur) => (cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n]));
  const toggleAll = () => setSelected((cur) => (cur.length === addable.length ? [] : addable.map((r) => r.row)));
  const countFor = { qualified: sum?.qualified, rejected: sum?.rejected, duplicate: sum?.duplicates, phone_only: sum?.phone_only };

  const Card = ({ label, value, tone }) => (
    <div className={`rounded-xl border p-3 ${tile}`}>
      <p className={`text-xs ${subtext}`}>{label}</p>
      <p className={`text-2xl font-semibold ${tone || heading}`}>{value ?? "–"}</p>
    </div>
  );

  return (
    <section>
      <div className={`rounded-2xl p-6 border ${card}`}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className={`text-base font-semibold ${heading}`}>Upload CSV / Excel</h3>
            <p className={`text-sm mt-1 ${subtext}`}>
              Upload a .csv, .xlsx or .xls file. Needs an <code>Email</code> or <code>Phone</code> column; <code>Name</code>,{" "}
              <code>Company</code>, <code>Job Title</code> are optional. The scraper validates and scores every row. Review the list, then add the leads you want to My Leads.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={subtext}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) pick(e.dataTransfer.files?.[0]);
            }}
            className={`flex items-center gap-3 rounded-xl border-2 border-dashed p-4 cursor-pointer ${darkMode ? "border-slate-700" : "border-slate-300"} ${busy ? "opacity-60 pointer-events-none" : ""}`}
          >
            <FileSpreadsheet className="h-6 w-6 text-[#00b5ad] shrink-0" />
            <span className={`text-sm truncate ${file ? heading : subtext}`}>
              {file ? `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)` : "Click to choose a file or drop it here"}
            </span>
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = null; }} />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={run} disabled={!file || busy}>
              <Play className="h-4 w-4" /> {busy ? "Running…" : "Run Scraper"}
            </Button>
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 text-red-700 p-3 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> <span>{error}</span>
          </div>
        )}

        {(busy || job) && phase !== "idle" && (
          <div className="mt-5">
            <div className="flex items-center justify-between text-sm mb-1">
              <span className={heading}>{STATUS_TEXT[phase]}</span>
              {job?.total > 0 && (
                <span className={subtext}>
                  {job.processed} / {job.total} records
                </span>
              )}
            </div>
            <div className={`h-2 rounded-full overflow-hidden ${darkMode ? "bg-slate-800" : "bg-slate-200"}`}>
              <div className="h-full bg-[#00b5ad] transition-all" style={{ width: `${phase === "done" ? 100 : pct}%` }} />
            </div>
          </div>
        )}

        {sum && (
          <div className="mt-5">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card label="Total records" value={sum.total} />
              <Card label="Qualified" value={sum.qualified} tone="text-emerald-500" />
              <Card label="Rejected" value={sum.rejected} tone="text-red-500" />
              <Card label="Duplicates" value={sum.duplicates} tone="text-amber-500" />
            </div>
            <p className={`text-xs mt-2 ${subtext}`}>
              Invalid emails: {sum.invalid_email} · Invalid phone numbers: {sum.invalid_phone} · Phone-only follow-ups: {sum.phone_only}
              {sum.failed ? ` · Processing failures: ${sum.failed}` : ""}
            </p>

            {job.warnings?.map((w) => (
              <p key={w} className="text-xs mt-1 text-amber-600">⚠ {w}</p>
            ))}

            {saved && (
              <p className={`text-sm mt-3 ${heading}`}>
                Added to My Leads: <b>{saved.created}</b> added
                {saved.skipped?.length ? `, ${saved.skipped.length} skipped (already in the CRM)` : ""}
                {saved.failed?.length ? `, ${saved.failed.length} failed` : ""}.
              </p>
            )}

            <div className={`flex flex-wrap gap-1 mt-4 border-b ${divider}`}>
              {TABS.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setTab(key); setShown(PAGE); }}
                  className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 -mb-px ${tab === key ? "border-[#00b5ad] text-[#00b5ad] font-medium" : `border-transparent ${subtext}`}`}
                >
                  <Icon className="h-4 w-4" /> {label} ({countFor[key] ?? 0})
                </button>
              ))}
            </div>

            {tab === "qualified" && addable.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
                <p className={`text-xs ${subtext}`}>Tick the leads you want in My Leads.</p>
                <div className="flex gap-2">
                  <Button variant="secondary" onClick={() => save(job.jobId, selected)} disabled={saving || selected.length === 0}>
                    {saving ? "Adding…" : `Add selected (${selected.length})`}
                  </Button>
                  <Button onClick={() => save(job.jobId)} disabled={saving}>
                    {saving ? "Adding…" : `Add all ${addable.length}`}
                  </Button>
                </div>
              </div>
            )}

            {rows.length === 0 ? (
              <p className={`text-sm py-6 text-center ${subtext}`}>No rows in this group.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm mt-2">
                  <thead>
                    <tr className={`text-left text-xs ${subtext}`}>
                      {tab === "qualified" && (
                        <th className="py-2 pr-3 w-8">
                          <input type="checkbox" aria-label="Select all" checked={addable.length > 0 && selected.length === addable.length} onChange={toggleAll} />
                        </th>
                      )}
                      <th className="py-2 pr-3">Row</th>
                      <th className="pr-3">Name</th>
                      <th className="pr-3">Email</th>
                      <th className="pr-3">Phone</th>
                      <th className="pr-3">Company</th>
                      {tab === "qualified" ? <th className="pr-3">Score</th> : <th>Reason</th>}
                      {tab === "qualified" && <th>Email check</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, shown).map((r) => (
                      <tr key={r.row} className={`border-t ${divider} ${heading}`}>
                        {tab === "qualified" && (
                          <td className="py-2 pr-3">
                            {savedRows.includes(r.row) ? (
                              <span className="text-xs text-emerald-500">Added</span>
                            ) : (
                              <input type="checkbox" aria-label={`Select row ${r.row}`} checked={selected.includes(r.row)} onChange={() => toggleRow(r.row)} />
                            )}
                          </td>
                        )}
                        <td className="py-2 pr-3">{r.row}</td>
                        <td className="pr-3">{r.name || "–"}</td>
                        <td className="pr-3 break-all">{r.email || "–"}</td>
                        <td className="pr-3">{r.phone || "–"}</td>
                        <td className="pr-3">{r.company || "–"}</td>
                        {tab === "qualified" ? (
                          <>
                            <td className="pr-3 font-medium">{r.score}</td>
                            <td className={subtext}>{r.email_status}</td>
                          </>
                        ) : (
                          <td className={subtext}>{(r.reasons || []).join("; ")}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > shown && (
                  <div className="text-center py-3">
                    <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
                      Show more ({rows.length - shown} left)
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
