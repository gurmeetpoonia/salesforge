// Inbox page: every campaign email sent to HR, with the replies that came back.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { inboxService, campaignService } from "@/services";
import {
  useUptoStyles,
  UptoPage,
  UptoHero,
  UptoButton,
  UptoSpinner,
  UptoError,
  UptoEmptyState,
} from "@/components/UI/UptoHooks";
import {
  Inbox as InboxIcon,
  RefreshCw,
  Search,
  Send,
  MessageSquareReply,
  Clock,
  TrendingUp,
  MailOpen,
  MousePointerClick,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  Building2,
  Briefcase,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

const PAGE_SIZE = 20;
const REFRESH_MS = 30000;

const STATUS_TABS = [
  { key: "all", label: "All" },
  { key: "replied", label: "Replied" },
  { key: "waiting", label: "Waiting" },
  { key: "bounced", label: "Bounced" },
];

const STATUS_STYLE = {
  replied: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  waiting: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  bounced: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
};
const STATUS_LABEL = { replied: "Replied", waiting: "Waiting for reply", bounced: "Bounced" };

const glass =
  "rounded-2xl border border-white/60 bg-white/65 shadow-[0_12px_40px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_12px_40px_rgba(0,0,0,0.40)]";

const formatWhen = (value) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const formatFull = (value) => {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : "";
};

const StatusBadge = ({ status }) => (
  <span
    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
      STATUS_STYLE[status] || STATUS_STYLE.waiting
    }`}
  >
    {STATUS_LABEL[status] || status}
  </span>
);

const StatCard = ({ icon: Icon, label, value, hint, tone }) => (
  <div className={`${glass} flex items-center gap-4 p-4`}>
    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tone}`}>
      <Icon className="h-5 w-5" />
    </span>
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className="text-2xl font-semibold text-slate-900 dark:text-white">{value}</p>
      {hint && <p className="truncate text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  </div>
);

const INTENT_STYLE = {
  INTERESTED: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  MEETING_REQUEST: "bg-blue-500/10 text-blue-600 border-blue-500/20",
  QUESTION: "bg-amber-500/10 text-amber-600 border-amber-500/20",
  NOT_INTERESTED: "bg-rose-500/10 text-rose-600 border-rose-500/20",
  OUT_OF_OFFICE: "bg-slate-500/10 text-slate-600 border-slate-500/20",
};

// AI analysis saved on a reply (intent, summary, suggested action). Shown only when it exists.
const ReplyAnalysis = ({ analysis, s }) => {
  if (!analysis || !(analysis.intent || analysis.summary || analysis.suggestedAction)) return null;
  return (
    <div className="mt-3 rounded-xl border border-violet-500/20 bg-violet-500/5 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-400">
        <Sparkles className="h-3.5 w-3.5" /> AI reply analysis
      </p>
      {analysis.intent && (
        <span
          className={`mb-2 inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
            INTENT_STYLE[analysis.intent] || INTENT_STYLE.OUT_OF_OFFICE
          }`}
        >
          {String(analysis.intent).replaceAll("_", " ")}
        </span>
      )}
      {analysis.sentiment && (
        <p className={`text-sm ${s.body}`}>
          <strong>Sentiment:</strong> {String(analysis.sentiment)}
        </p>
      )}
      {analysis.summary && (
        <p className={`text-sm ${s.body}`}>
          <strong>Summary:</strong> {String(analysis.summary)}
        </p>
      )}
      {analysis.suggestedAction && (
        <p className={`text-sm ${s.body}`}>
          <strong>Suggested action:</strong> {String(analysis.suggestedAction)}
        </p>
      )}
    </div>
  );
};

const displayName = (item) => item.leadName || item.recipient;

const Inbox = () => {
  const [searchParams] = useSearchParams();
  const s = useUptoStyles();
  const { darkMode } = s;

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, pages: 1 });
  const [summary, setSummary] = useState({ sent: 0, replied: 0, waiting: 0, bounced: 0, replyRate: 0 });
  const [replyDetectionOn, setReplyDetectionOn] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [status, setStatus] = useState(() => {
  const filter = searchParams.get("status");
  return ["all", "replied", "waiting", "bounced"].includes(filter)
    ? filter
    : "all";
});
  const [campaignId, setCampaignId] = useState("");
  const [campaigns, setCampaigns] = useState([]);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const filtersRef = useRef({});
  filtersRef.current = { status, campaignId, q, page };

  const load = useCallback(async ({ silent = false } = {}) => {
    const f = filtersRef.current;
    if (!silent) setLoading(true);
    try {
      const data = await inboxService.list({
        status: f.status,
        campaignId: f.campaignId || undefined,
        q: f.q || undefined,
        page: f.page,
        limit: PAGE_SIZE,
      });
      setItems(Array.isArray(data?.items) ? data.items : []);
      setPagination(data?.pagination || { total: 0, pages: 1 });
      if (data?.summary) setSummary(data.summary);
      if (data?.replyDetection) setReplyDetectionOn(Boolean(data.replyDetection.enabled));
      setError(null);
    } catch (err) {
      if (!silent) setError(err?.message || "Could not load the inbox.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Reload whenever a filter or the page changes.
  useEffect(() => {
    load();
  }, [load, status, campaignId, q, page]);

  // Keep the list fresh while the page is open.
  useEffect(() => {
    const timer = setInterval(() => load({ silent: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setQ(searchInput.trim());
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Campaign filter options.
  useEffect(() => {
    let cancelled = false;
    campaignService
      .list({ limit: 100 })
      .then((res) => {
        if (!cancelled) setCampaigns(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the full email + replies for the selected row.
  const loadDetail = useCallback(async (id, { silent = false } = {}) => {
    if (!id) return;
    if (!silent) {
      setDetailLoading(true);
      setDetailError(null);
    }
    try {
      const data = await inboxService.get(id);
      setDetail(data);
    } catch (err) {
      if (!silent) setDetailError(err?.message || "Could not load this email.");
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  // When the list refreshes, also refresh the open email so a new reply shows up.
  useEffect(() => {
    if (selectedId) loadDetail(selectedId, { silent: true });
  }, [items, selectedId, loadDetail]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await inboxService.sync();
      if (res?.alreadyRunning) toast.info("A mailbox check is already running.");
      else if (res?.recorded > 0) toast.success(`${res.recorded} new ${res.recorded === 1 ? "reply" : "replies"} found.`);
      else toast.success("Mailbox checked. No new replies.");
      await load({ silent: true });
    } catch (err) {
      toast.error(err?.message || "Could not check the mailbox.");
    } finally {
      setSyncing(false);
    }
  };

  const changeStatus = (key) => {
    setStatus(key);
    setPage(1);
  };

  const tabCount = (key) => {
    if (key === "all") return summary.sent;
    return summary[key] ?? 0;
  };

  const noEmailsAtAll = !loading && !error && summary.sent === 0 && !q && !campaignId;
  const inputCls = `rounded-xl border px-3 py-2 text-sm outline-none transition focus:ring-2 focus:ring-[#00b5ad]/40 ${s.input}`;

  return (
    <UptoPage>
      <UptoHero
        title="Inbox"
        subtitle="Every campaign email sent to HR, and the replies that came back."
        darkMode={darkMode}
        actions={
          <UptoButton variant="primary" onClick={handleSync} disabled={syncing}>
            <RefreshCw className={`mr-1.5 inline h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Checking..." : "Check for replies"}
          </UptoButton>
        }
      />

      {!replyDetectionOn && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Reply detection is not connected, so replies cannot appear yet. Set SMTP_USER and SMTP_PASS (a Gmail App
            Password) in backend/.env and restart the backend.
          </span>
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Send} label="Emails sent" value={summary.sent} tone="bg-teal-500/10 text-teal-500" />
        <StatCard icon={MessageSquareReply} label="Replied" value={summary.replied} tone="bg-emerald-500/10 text-emerald-500" />
        <StatCard icon={Clock} label="Waiting for reply" value={summary.waiting} tone="bg-amber-500/10 text-amber-500" />
        <StatCard
          icon={TrendingUp}
          label="Reply rate"
          value={`${summary.replyRate}%`}
          hint={summary.bounced ? `${summary.bounced} bounced` : undefined}
          tone="bg-blue-500/10 text-blue-500"
        />
      </div>

      {noEmailsAtAll ? (
        <UptoEmptyState
          icon={InboxIcon}
          title="No emails sent yet"
          body="When a campaign sends emails to HR contacts, they show up here with their replies."
        />
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap gap-2">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => changeStatus(tab.key)}
                  className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                    status === tab.key
                      ? "border-[#00b5ad] bg-[#00b5ad] text-white"
                      : darkMode
                      ? "border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {tab.label} <span className="opacity-70">({tabCount(tab.key)})</span>
                </button>
              ))}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search name, company, email, subject"
                  className={`${inputCls} w-full pl-9 sm:w-72`}
                />
              </div>
              <select
                value={campaignId}
                onChange={(e) => {
                  setCampaignId(e.target.value);
                  setPage(1);
                }}
                className={inputCls}
              >
                <option value="">All campaigns</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <UptoError error={error} onRetry={() => load()} />}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
            {/* Left: list of sent emails */}
            <div className={`${glass} flex flex-col overflow-hidden ${selectedId ? "hidden lg:flex" : "flex"}`}>
              <div className="max-h-[640px] flex-1 overflow-y-auto">
                {loading && (
                  <div className="p-8">
                    <UptoSpinner />
                  </div>
                )}
                {!loading && !error && items.length === 0 && (
                  <div className="p-8">
                    <UptoEmptyState
                      icon={InboxIcon}
                      title="Nothing here"
                      body="No emails match this filter or search."
                    />
                  </div>
                )}
                {!loading &&
                  items.map((item) => {
                    const active = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className={`flex w-full items-start gap-3 border-b px-4 py-3 text-left transition ${s.divider} ${
                          active
                            ? darkMode
                              ? "bg-teal-500/10"
                              : "bg-teal-50"
                            : darkMode
                            ? "hover:bg-white/5"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-500/10 text-sm font-semibold text-teal-600 dark:text-teal-400">
                          {String(displayName(item)).trim().charAt(0).toUpperCase() || "?"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className={`truncate text-sm font-semibold ${s.heading}`}>{displayName(item)}</span>
                            <span className={`shrink-0 text-xs ${s.muted}`}>
                              {formatWhen(item.status === "replied" ? item.lastReplyAt : item.sentAt)}
                            </span>
                          </span>
                          <span className={`block truncate text-sm ${s.body}`}>{item.subject}</span>
                          <span className={`block truncate text-xs ${s.subtext}`}>
                            {item.status === "replied" && item.replies[0]?.text
                              ? `Reply: ${item.replies[0].text}`
                              : item.bodyPreview || item.company || item.recipient}
                          </span>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <StatusBadge status={item.status} />
                            {item.opened && <MailOpen className="h-3.5 w-3.5 text-slate-400" title="Opened" />}
                            {item.clicked && <MousePointerClick className="h-3.5 w-3.5 text-slate-400" title="Clicked" />}
                          </span>
                        </span>
                      </button>
                    );
                  })}
              </div>
              {pagination.pages > 1 && (
                <div className={`flex items-center justify-between border-t px-4 py-2.5 text-sm ${s.divider} ${s.subtext}`}>
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" /> Prev
                  </button>
                  <span>
                    Page {page} of {pagination.pages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= pagination.pages}
                    onClick={() => setPage((p) => p + 1)}
                    className="inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Right: the email and its replies */}
            <div className={`${glass} min-h-[320px] p-5 ${selectedId ? "block" : "hidden lg:block"}`}>
              {!selectedId && (
                <div className="flex h-full min-h-[280px] flex-col items-center justify-center text-center">
                  <InboxIcon className={`mb-3 h-9 w-9 ${s.muted}`} />
                  <p className={`text-sm font-medium ${s.heading}`}>Select an email</p>
                  <p className={`mt-1 text-sm ${s.subtext}`}>Pick an email on the left to see what was sent and any reply.</p>
                </div>
              )}

              {selectedId && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className={`mb-3 inline-flex items-center gap-1 text-sm lg:hidden ${s.subtext}`}
                  >
                    <ArrowLeft className="h-4 w-4" /> Back to list
                  </button>

                  {detailLoading && !detail && <UptoSpinner />}
                  {detailError && <UptoError error={detailError} onRetry={() => loadDetail(selectedId)} />}

                  {detail && (
                    <div>
                      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className={`truncate text-lg font-semibold ${s.heading}`}>{detail.subject}</h2>
                          <p className={`mt-0.5 text-sm ${s.subtext}`}>
                            To <span className={`font-medium ${s.body}`}>{displayName(detail)}</span>
                            {detail.leadName ? ` <${detail.recipient}>` : ""}
                          </p>
                          <div className={`mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs ${s.subtext}`}>
                            {detail.company && (
                              <span className="inline-flex items-center gap-1">
                                <Building2 className="h-3.5 w-3.5" /> {detail.company}
                              </span>
                            )}
                            {detail.jobTitle && (
                              <span className="inline-flex items-center gap-1">
                                <Briefcase className="h-3.5 w-3.5" /> {detail.jobTitle}
                              </span>
                            )}
                            {detail.campaignName && <span>Campaign: {detail.campaignName}</span>}
                            {detail.step && <span>Step {detail.step}</span>}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1.5">
                          <StatusBadge status={detail.status} />
                          <div className={`flex items-center gap-2 text-xs ${s.subtext}`}>
                            {detail.opened && (
                              <span className="inline-flex items-center gap-1">
                                <MailOpen className="h-3.5 w-3.5" /> Opened
                              </span>
                            )}
                            {detail.clicked && (
                              <span className="inline-flex items-center gap-1">
                                <MousePointerClick className="h-3.5 w-3.5" /> Clicked
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Sent email */}
                      <div className={`rounded-2xl border p-4 ${s.divider} ${darkMode ? "bg-slate-900/60" : "bg-slate-50/80"}`}>
                        <p className={`mb-2 text-xs font-medium uppercase tracking-wide ${s.muted}`}>
                          You sent · {formatFull(detail.sentAt)}
                        </p>
                        {detail.hasBody ? (
                          <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${s.body}`}>{detail.body}</p>
                        ) : (
                          <p className={`text-sm italic ${s.subtext}`}>
                            The text of this email was not saved because it was sent before the Inbox was added.
                          </p>
                        )}
                      </div>

                      {/* Replies */}
                      <div className="mt-4 space-y-3">
                        {detail.replies.length === 0 && (
                          <div className={`rounded-2xl border border-dashed p-4 text-sm ${s.divider} ${s.subtext}`}>
                            {detail.status === "bounced"
                              ? "This email bounced, so no reply is expected."
                              : "No reply yet. New replies appear here automatically."}
                          </div>
                        )}
                        {detail.replies.map((reply) => (
                          <div
                            key={reply.id}
                            className={`rounded-2xl border p-4 ${
                              darkMode ? "border-emerald-500/20 bg-emerald-500/5" : "border-emerald-200 bg-emerald-50/70"
                            }`}
                          >
                            <p className={`mb-2 text-xs font-medium uppercase tracking-wide text-emerald-600 dark:text-emerald-400`}>
                              Reply from {reply.from} · {formatFull(reply.repliedAt)}
                            </p>
                            {reply.hasText ? (
                              <p className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${s.body}`}>{reply.text}</p>
                            ) : (
                              <p className={`text-sm italic ${s.subtext}`}>
                                A reply was received, but its text could not be read. Open your mailbox to see it.
                              </p>
                            )}
                            <ReplyAnalysis analysis={reply.analysis} s={s} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </UptoPage>
  );
};

export default Inbox;
