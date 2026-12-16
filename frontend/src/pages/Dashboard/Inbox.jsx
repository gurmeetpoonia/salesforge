// Inbox page: all lead conversations in one place (glass + soft 3D look, light and dark mode).
// Left: list of conversations (All / Unread / Interested). Right: the opened conversation with
// Conversation, Lead Details and AI Insights tabs, and a box to answer the lead.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { inboxService, campaignService } from "@/services";
import { UptoPage, UptoButton, UptoSpinner, UptoError } from "@/components/UI/UptoHooks";
import {
  Inbox as InboxIcon,
  RefreshCw,
  Search,
  Send,
  MessageSquareReply,
  ThumbsUp,
  CalendarCheck,
  Clock,
  Mail,
  MailOpen,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  AlertCircle,
  CheckCircle2,
  CheckCheck,
  SlidersHorizontal,
  Sparkles,
  Timer,
  X,
} from "lucide-react";
import { toast } from "sonner";

const PAGE_SIZE = 25;
const REFRESH_MS = 30000;
const REPLY_STATUSES = ["replied", "waiting", "bounced", "all"];

// Intent shown on a conversation. OTHER has no badge.
const INTENTS = {
  INTERESTED: { label: "Interested", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" },
  MEETING_REQUEST: { label: "Meeting Request", cls: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30" },
  FOLLOW_UP: { label: "Follow-up", cls: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30" },
  QUESTION: { label: "Question", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30" },
  NOT_INTERESTED: { label: "Not interested", cls: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30" },
  OPT_OUT: { label: "Opt-out", cls: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30" },
  OUT_OF_OFFICE: { label: "Auto-reply", cls: "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30" },
};
const INTENT_OPTIONS = [
  ["INTERESTED", "Interested"],
  ["MEETING_REQUEST", "Meeting request"],
  ["FOLLOW_UP", "Follow-up"],
  ["QUESTION", "Question"],
  ["NOT_INTERESTED", "Not interested"],
  ["OPT_OUT", "Opt-out"],
  ["OUT_OF_OFFICE", "Auto-reply"],
  ["OTHER", "Other"],
];

const AVATAR_TONES = [
  ["#14b8a6", "#0d9488"],
  ["#6366f1", "#4f46e5"],
  ["#f59e0b", "#d97706"],
  ["#ec4899", "#db2777"],
  ["#0ea5e9", "#0284c7"],
  ["#8b5cf6", "#7c3aed"],
  ["#10b981", "#059669"],
  ["#f97316", "#ea580c"],
];

// Glass surfaces: `panel` = a big pane, `softPanel` = a lighter card inside a pane.
const panel =
  "rounded-3xl border border-white/70 bg-white/55 backdrop-blur-2xl shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_18px_50px_-12px_rgba(15,23,42,0.18),0_4px_14px_-4px_rgba(15,23,42,0.08)] " +
  "dark:border-white/10 dark:bg-white/[0.045] dark:shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_24px_60px_-14px_rgba(0,0,0,0.65),0_4px_16px_-4px_rgba(0,0,0,0.4)]";
const softPanel =
  "border border-white/70 bg-white/60 backdrop-blur-xl shadow-[0_8px_24px_-10px_rgba(15,23,42,0.18)] dark:border-white/10 dark:bg-white/[0.05] dark:shadow-[0_8px_24px_-10px_rgba(0,0,0,0.6)]";
const inputGlass =
  "border border-slate-900/10 bg-white/70 backdrop-blur-xl text-slate-900 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-[#00b5ad]/40 dark:border-white/10 dark:bg-black/20 dark:text-white";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Card that tilts toward the pointer (CSS perspective). It writes the transform directly, no re-renders.
const Tilt = ({ children, className = "", max = 7 }) => {
  const ref = useRef(null);
  const move = (e) => {
    if (!ref.current || prefersReducedMotion()) return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    ref.current.style.transform = `perspective(700px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg)`;
    ref.current.style.setProperty("--gx", `${((x + 0.5) * 100).toFixed(0)}%`);
    ref.current.style.setProperty("--gy", `${((y + 0.5) * 100).toFixed(0)}%`);
  };
  const leave = () => {
    if (ref.current) ref.current.style.transform = "perspective(700px) rotateX(0deg) rotateY(0deg)";
  };
  return (
    <div
      ref={ref}
      onMouseMove={move}
      onMouseLeave={leave}
      className={`relative will-change-transform transition-transform duration-200 ease-out ${className}`}
      style={{ transformStyle: "preserve-3d" }}
    >
      {children}
    </div>
  );
};

const Spark = ({ values, color }) => {
  const max = Math.max(1, ...values);
  const w = 84;
  const h = 28;
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - (v / max) * (h - 6)]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const id = `sg-${color.replace("#", "")}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="hidden shrink-0 sm:block" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const toDate = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
// List time: "10:30 AM" today, "Yesterday", otherwise "Apr 24".
const listTime = (v) => {
  const d = toDate(v);
  if (!d) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startOfToday) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.getTime() >= startOfToday - 86400000) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const fullTime = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
};

const formatHours = (h) => {
  if (h == null) return "—";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace(/\.0$/, "")}h`;
  return `${Math.round(h / 24)}d`;
};

const nameOf = (item) => item.leadName || item.recipient || "Unknown";
const initialOf = (name) => String(name || "?").trim().charAt(0).toUpperCase() || "?";
const toneOf = (name) => {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
};

const Avatar = ({ name, size = "h-11 w-11 text-base" }) => {
  const [a, b] = toneOf(name);
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white shadow-[0_4px_10px_-2px_rgba(15,23,42,0.35),inset_0_1px_0_rgba(255,255,255,0.35)] ${size}`}
      style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}
    >
      {initialOf(name)}
    </span>
  );
};

const IntentBadge = ({ intent }) => {
  const meta = INTENTS[intent];
  if (!meta) return null;
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}>
      {meta.label}
    </span>
  );
};

const StatCard = ({ icon: Icon, value, label, color, active, onClick, spark, hint }) => (
  <Tilt className={`group rounded-2xl ${active ? "ring-2 ring-[#00b5ad]/60" : ""}`}>
    <button type="button" onClick={onClick} className={`relative block w-full rounded-2xl p-4 text-left ${panel} rounded-2xl`}>
      <span
        className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: `radial-gradient(220px circle at var(--gx,50%) var(--gy,0%), ${color}26, transparent 70%)` }}
      />
      <span className="relative flex items-center gap-3" style={{ transform: "translateZ(24px)" }}>
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-white shadow-[0_8px_18px_-6px_rgba(15,23,42,0.5),inset_0_1px_0_rgba(255,255,255,0.4)]"
          style={{ background: `linear-gradient(145deg, ${color}, ${color}cc)` }}
        >
          <Icon className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-2xl font-semibold leading-tight text-slate-900 dark:text-white">{value}</span>
          <span className="block truncate text-sm text-slate-600 dark:text-slate-300">{label}</span>
          {hint && <span className="block truncate text-[11px] text-slate-400">{hint}</span>}
        </span>
        {spark && spark.length > 1 && <Spark values={spark} color={color} />}
      </span>
    </button>
  </Tilt>
);

const Field = ({ label, value }) => (
  <div className={`rounded-xl px-3 py-2.5 ${softPanel}`}>
    <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
    <p className="mt-0.5 break-words text-sm text-slate-900 dark:text-slate-100">{value || "—"}</p>
  </div>
);

const Inbox = () => {
  const [searchParams] = useSearchParams();

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, pages: 1 });
  const [summary, setSummary] = useState({ sent: 0, replied: 0, waiting: 0, bounced: 0, unread: 0, interested: 0, meetingRequests: 0 });
  const [insights, setInsights] = useState({ trend: [], medianReplyHours: null });
  const [replyDetectionOn, setReplyDetectionOn] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Dashboard cards open /inbox?status=replied|waiting|bounced
  const [status, setStatus] = useState(() => {
    const f = searchParams.get("status");
    return REPLY_STATUSES.includes(f) ? f : "replied";
  });
  const [tab, setTab] = useState("all"); // all | unread | interested | meeting
  const [campaignId, setCampaignId] = useState("");
  const [campaigns, setCampaigns] = useState([]);
  const [showFilters, setShowFilters] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [detailTab, setDetailTab] = useState("conversation");
  const [syncing, setSyncing] = useState(false);

  const [composeTab, setComposeTab] = useState("reply");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const composerRef = useRef(null);

  const filtersRef = useRef({});
  filtersRef.current = { status, tab, campaignId, q, page };

  const notifySidebar = () => window.dispatchEvent(new Event("inbox:changed"));

  const load = useCallback(async ({ silent = false } = {}) => {
    const f = filtersRef.current;
    if (!silent) setLoading(true);
    try {
      const data = await inboxService.list({
        status: f.status,
        tab: f.tab,
        campaignId: f.campaignId || undefined,
        q: f.q || undefined,
        page: f.page,
        limit: PAGE_SIZE,
      });
      setItems(Array.isArray(data?.items) ? data.items : []);
      setPagination(data?.pagination || { total: 0, pages: 1 });
      if (data?.summary) setSummary((prev) => ({ ...prev, ...data.summary }));
      setInsights({
        trend: Array.isArray(data?.trend) ? data.trend : [],
        medianReplyHours: data?.medianReplyHours ?? null,
      });
      if (data?.replyDetection) setReplyDetectionOn(Boolean(data.replyDetection.enabled));
      setError(null);
    } catch (err) {
      if (!silent) setError(err?.message || "Could not load the inbox.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, status, tab, campaignId, q, page]);

  useEffect(() => {
    const timer = setInterval(() => load({ silent: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setQ(searchInput.trim());
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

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

  // On a wide screen the first conversation opens by itself (like a mail app).
  useEffect(() => {
    if (selectedId || !items.length) return;
    if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(min-width: 1024px)").matches) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId]);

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
      if (!silent) setDetailError(err?.message || "Could not load this conversation.");
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  // Opening a conversation: load it, mark it read and reset the answer box.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    setDetailTab("conversation");
    setComposeTab("reply");
    setDraft("");
    loadDetail(selectedId);
    const row = items.find((i) => i.id === selectedId);
    if (row && row.unread) {
      inboxService
        .markRead(selectedId, true)
        .then(() => {
          setItems((prev) => prev.map((i) => (i.id === selectedId ? { ...i, unread: false } : i)));
          setSummary((prev) => ({ ...prev, unread: Math.max(0, (prev.unread || 0) - 1) }));
          notifySidebar();
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadDetail]);

  // A new reply shows up in the opened conversation when the list refreshes.
  useEffect(() => {
    if (selectedId) loadDetail(selectedId, { silent: true });
  }, [items, selectedId, loadDetail]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await inboxService.sync();
      if (res?.alreadyRunning) toast.info("A mailbox check is already running.");
      else if (res?.tooSoon) toast.info("Mailbox was just checked. Please wait a few seconds.");
      else if (res?.recorded > 0) toast.success(`${res.recorded} new ${res.recorded === 1 ? "reply" : "replies"} found.`);
      else toast.success("Mailbox checked. No new replies.");
      await load({ silent: true });
      notifySidebar();
    } catch (err) {
      toast.error(err?.message || "Could not check the mailbox.");
    } finally {
      setSyncing(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await inboxService.markAllRead();
      setItems((prev) => prev.map((i) => ({ ...i, unread: false })));
      setSummary((prev) => ({ ...prev, unread: 0 }));
      notifySidebar();
      toast.success("All conversations marked as read.");
      if (tab === "unread") load({ silent: true });
    } catch (err) {
      toast.error(err?.message || "Could not mark as read.");
    }
  };

  const handleMarkUnread = async () => {
    if (!detail) return;
    try {
      await inboxService.markRead(detail.id, false);
      setItems((prev) => prev.map((i) => (i.id === detail.id ? { ...i, unread: true } : i)));
      setSummary((prev) => ({ ...prev, unread: (prev.unread || 0) + 1 }));
      notifySidebar();
      toast.success("Marked as unread.");
    } catch (err) {
      toast.error(err?.message || "Could not update.");
    }
  };

  const handleLabel = async (value) => {
    if (!detail) return;
    const label = value || null;
    try {
      const res = await inboxService.setLabel(detail.id, label);
      await loadDetail(detail.id, { silent: true });
      await load({ silent: true });
      if (res) toast.success(label ? "Label updated." : "Label set to automatic.");
    } catch (err) {
      toast.error(err?.message || "Could not change the label.");
    }
  };

  const handleSend = async () => {
    if (!detail || !draft.trim()) return;
    setSending(true);
    try {
      const updated = await inboxService.reply(detail.id, draft.trim());
      setDetail(updated);
      setDraft("");
      toast.success("Reply sent.");
      await load({ silent: true });
      notifySidebar();
    } catch (err) {
      toast.error(err?.message || "Could not send the reply.");
    } finally {
      setSending(false);
    }
  };

  const useSuggestion = () => {
    if (!detail?.suggestedReply) return;
    setDraft(detail.suggestedReply);
    setComposeTab("reply");
    setTimeout(() => composerRef.current && composerRef.current.focus(), 0);
  };

  // Keyboard: j/k (or arrows) move through the list, / focuses the search, Esc goes back.
  const searchRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target?.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else setSelectedId(null);
        return;
      }
      if (typing || !items.length) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedId(items[Math.min(items.length - 1, idx + 1)].id);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedId(items[Math.max(0, idx - 1)].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, selectedId]);

  const changeTab = (key) => {
    setTab(key);
    setPage(1);
  };
  const changeStatus = (key) => {
    setStatus(key);
    setTab("all");
    setPage(1);
    setSelectedId(null);
  };

  // The thread: sent email, replies and our own answers in time order.
  const thread = useMemo(() => {
    if (!detail) return [];
    const rows = [];
    (detail.replies || []).forEach((r) => rows.push({ kind: "reply", at: r.repliedAt, data: r }));
    (detail.outgoing || []).forEach((o) => rows.push({ kind: "out", at: o.sentAt, data: o }));
    return rows.sort((a, b) => new Date(a.at) - new Date(b.at));
  }, [detail]);

  const hasReplies = Boolean(detail && detail.replies && detail.replies.length);
  const analysis = detail?.analysis || null;
  const noEmailsAtAll = !loading && !error && summary.sent === 0 && !q && !campaignId;
  const tabCounts = { all: summary.replied, unread: summary.unread, interested: summary.interested };
  const searchPlaceholder = "Search conversations...  ( / )";
  const sentSpark = insights.trend.map((d) => d.sent);
  const replySpark = insights.trend.map((d) => d.replied);

  const listTabs = [
    ["all", "All"],
    ["unread", "Unread"],
    ["interested", "Interested"],
  ];

  return (
    <UptoPage>
      {/* soft colored glow behind the glass panels */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-24 top-10 h-96 w-96 rounded-full bg-teal-400/25 blur-3xl dark:bg-teal-500/15" />
        <div className="absolute right-0 top-1/3 h-[28rem] w-[28rem] rounded-full bg-sky-400/20 blur-3xl dark:bg-indigo-500/15" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-fuchsia-300/20 blur-3xl dark:bg-fuchsia-500/10" />
      </div>
      <div className="relative z-10 pt-6 md:pt-8">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_12px_24px_-8px_rgba(0,181,173,0.8),inset_0_1px_0_rgba(255,255,255,0.4)]">
          <Mail className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">Inbox</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Manage all your lead conversations in one place</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> Live
        </span>
        {insights.medianReplyHours != null && (
          <span
            title="Median time between sending an email and the first reply"
            className={`hidden items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 md:inline-flex ${softPanel}`}
          >
            <Timer className="h-3.5 w-3.5 text-[#00b5ad]" />
            Median reply {formatHours(insights.medianReplyHours)}
          </span>
        )}
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={searchPlaceholder}
            className={`w-full rounded-full py-2 pl-9 pr-3 text-sm ${inputGlass}`}
          />
        </div>
        <UptoButton variant="primary" onClick={handleSync} disabled={syncing}>
          <RefreshCw className={`mr-1.5 inline h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Checking..." : "Check for replies"}
        </UptoButton>
      </div>

      {!replyDetectionOn && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Reply detection is not connected, so replies cannot appear yet. Set SMTP_USER and SMTP_PASS (a Gmail App
            Password) in backend/.env and restart the backend.
          </span>
        </div>
      )}

      {/* Stat cards */}
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          icon={MessageSquareReply}
          value={summary.replied}
          label="All Replies"
          color="#3b82f6"
          spark={replySpark}
          active={status === "replied" && tab === "all"}
          onClick={() => {
            changeStatus("replied");
          }}
        />
        <StatCard
          icon={ThumbsUp}
          value={summary.interested}
          label="Interested"
          color="#10b981"
          active={tab === "interested"}
          onClick={() => {
            setStatus("replied");
            changeTab("interested");
          }}
        />
        <StatCard
          icon={Clock}
          value={summary.unread}
          label="Unread"
          color="#f59e0b"
          active={tab === "unread"}
          onClick={() => {
            setStatus("replied");
            changeTab("unread");
          }}
        />
        <StatCard
          icon={CalendarCheck}
          value={summary.meetingRequests}
          label="Meeting Requests"
          color="#8b5cf6"
          active={tab === "meeting"}
          onClick={() => {
            setStatus("replied");
            changeTab("meeting");
          }}
        />
      </div>

      {noEmailsAtAll ? (
        <div className={`${panel} flex flex-col items-center px-6 py-16 text-center`}>
          <InboxIcon className="mb-3 h-10 w-10 text-slate-400" />
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No campaign emails yet</h2>
          <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Launch a campaign. Every email it sends will show up here, and the replies will appear under it.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:h-[calc(100vh-19rem)] lg:min-h-[560px] lg:grid-cols-[380px_minmax(0,1fr)]">
          {/* ---------- Left: conversation list ---------- */}
          <section className={`${panel} flex min-h-0 flex-col overflow-hidden ${selectedId ? "hidden lg:flex" : "flex"}`}>
            <div className="flex items-center gap-1 border-b border-slate-900/10 px-3 pt-2 dark:border-white/10">
              {listTabs.map(([key, label]) => {
                const active = tab === key && status === "replied";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (status !== "replied") setStatus("replied");
                      changeTab(key);
                    }}
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${
                      active
                        ? "border-[#00b5ad] text-[#00958e]"
                        : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                    }`}
                  >
                    {label} ({tabCounts[key] ?? 0})
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                title="Filters"
                className={`ml-auto mb-1 rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 dark:hover:bg-white/10 ${
                  showFilters || status !== "replied" || campaignId ? "text-[#00958e]" : ""
                }`}
              >
                <SlidersHorizontal className="h-4 w-4" />
              </button>
            </div>

            {showFilters && (
              <div className="space-y-2 border-b border-slate-900/10 bg-white/40 px-3 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    ["replied", "Replies"],
                    ["waiting", "Waiting"],
                    ["bounced", "Bounced"],
                    ["all", "All sent"],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => changeStatus(key)}
                      className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                        status === key
                          ? "border-[#00b5ad] bg-[#00b5ad]/10 text-[#00958e]"
                          : "border-slate-900/10 text-slate-600 hover:bg-white dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                      }`}
                    >
                      {label}
                      {key !== "all" && key !== "replied" ? ` (${summary[key] ?? 0})` : ""}
                    </button>
                  ))}
                </div>
                <select
                  value={campaignId}
                  onChange={(e) => {
                    setCampaignId(e.target.value);
                    setPage(1);
                  }}
                  className={`w-full rounded-xl px-3 py-2 text-sm ${inputGlass}`}
                >
                  <option value="">All campaigns</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00958e] hover:underline"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
                </button>
              </div>
            )}

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
              {loading ? (
                <div className="p-8">
                  <UptoSpinner />
                </div>
              ) : error ? (
                <div className="p-4">
                  <UptoError error={error} onRetry={() => load()} />
                </div>
              ) : items.length === 0 ? (
                <div className="px-6 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                  <Mail className="mx-auto mb-2 h-8 w-8 text-slate-300 dark:text-slate-600" />
                  {q || campaignId || tab !== "all" || status !== "replied"
                    ? "No conversations match these filters."
                    : "No replies yet. Use “Check for replies” after a lead answers."}
                </div>
              ) : (
                items.map((item) => {
                  const active = item.id === selectedId;
                  const isReplied = item.status === "replied";
                  const previewText = isReplied
                    ? item.lastReplyPreview
                    : item.status === "bounced"
                    ? "Email bounced. " + (item.subject || "")
                    : "Waiting for reply · " + (item.subject || "");
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`relative flex w-full items-start gap-3 rounded-2xl border px-3 py-3 text-left transition-all duration-200 ${
                        active
                          ? "translate-x-1 border-[#00b5ad]/40 bg-white/90 shadow-[0_14px_30px_-12px_rgba(0,181,173,0.55),0_2px_6px_rgba(15,23,42,0.08)] dark:bg-white/10"
                          : "border-transparent hover:-translate-y-px hover:bg-white/60 hover:shadow-[0_8px_20px_-10px_rgba(15,23,42,0.25)] dark:hover:bg-white/[0.06]"
                      }`}
                    >
                      <Avatar name={nameOf(item)} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span
                            className={`truncate text-sm text-slate-900 dark:text-white ${
                              item.unread ? "font-bold" : "font-semibold"
                            }`}
                          >
                            {nameOf(item)}
                          </span>
                          {item.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-[#00b5ad]" />}
                          {isReplied && <IntentBadge intent={item.intent} />}
                          <span className="ml-auto shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                            {listTime(item.lastReplyAt || item.sentAt)}
                          </span>
                        </span>
                        <span
                          className={`mt-0.5 block truncate text-[13px] ${
                            item.unread ? "text-slate-800 dark:text-slate-100" : "text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {previewText || "(no text)"}
                        </span>
                      </span>
                      <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                    </button>
                  );
                })
              )}
            </div>

            {pagination.pages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-900/10 px-3 py-2 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
                <span>
                  Page {page} of {pagination.pages}
                </span>
                <span className="flex gap-1">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-slate-900/10 p-1.5 disabled:opacity-40 dark:border-white/10"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= pagination.pages}
                    onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                    className="rounded-lg border border-slate-900/10 p-1.5 disabled:opacity-40 dark:border-white/10"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </span>
              </div>
            )}
          </section>

          {/* ---------- Right: opened conversation ---------- */}
          <section className={`${panel} flex min-h-0 flex-col overflow-hidden ${selectedId ? "flex" : "hidden lg:flex"}`}>
            {!selectedId ? (
              <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center text-slate-500 dark:text-slate-400">
                <Mail className="mb-3 h-10 w-10 text-slate-300 dark:text-slate-600" />
                <p className="text-sm">Select a conversation to read it.</p>
              </div>
            ) : detailLoading && !detail ? (
              <div className="p-10">
                <UptoSpinner />
              </div>
            ) : detailError ? (
              <div className="p-4">
                <UptoError error={detailError} onRetry={() => loadDetail(selectedId)} />
              </div>
            ) : detail ? (
              <>
                {/* Conversation header */}
                <div className="flex flex-wrap items-center gap-3 border-b border-slate-900/10 px-4 py-3 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/10 lg:hidden"
                    title="Back to the list"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                  <Avatar name={nameOf(detail)} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-slate-900 dark:text-white">{nameOf(detail)}</p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {detail.recipient}
                      {detail.leadName && detail.company ? ` • Lead: ${detail.leadName} (${detail.company})` : ""}
                    </p>
                  </div>
                  {hasReplies ? (
                    <select
                      value={detail.label || ""}
                      onChange={(e) => handleLabel(e.target.value)}
                      title="Conversation label"
                      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-sm font-medium text-emerald-700 outline-none focus:ring-2 focus:ring-[#00b5ad]/40 dark:text-emerald-300"
                    >
                      <option value="">
                        Auto: {INTENTS[detail.intent]?.label || "Other"}
                      </option>
                      {INTENT_OPTIONS.map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span
                      className={`rounded-full border px-3 py-1 text-xs font-medium ${
                        detail.status === "bounced"
                          ? "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300"
                          : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      {detail.status === "bounced" ? "Bounced" : "Waiting for reply"}
                    </span>
                  )}
                  {hasReplies && (
                    <button
                      type="button"
                      onClick={handleMarkUnread}
                      title="Mark as unread"
                      className="rounded-xl border border-slate-900/10 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                    >
                      <MailOpen className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {/* Tabs */}
                <div className="flex gap-5 border-b border-slate-900/10 px-4 dark:border-white/10">
                  {[
                    ["conversation", "Conversation"],
                    ["lead", "Lead Details"],
                    ["ai", "AI Insights"],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDetailTab(key)}
                      className={`-mb-px flex items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium transition ${
                        detailTab === key
                          ? "border-[#00b5ad] text-[#00958e]"
                          : "border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                      }`}
                    >
                      {key === "ai" && <Sparkles className="h-3.5 w-3.5 text-violet-500" />}
                      {label}
                    </button>
                  ))}
                </div>

                {/* Tab body */}
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                  {detailTab === "conversation" && (
                    <div className="space-y-4">
                      {/* Email we sent */}
                      <div className="flex gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_6px_14px_-4px_rgba(0,181,173,0.75)]">
                          <Mail className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1 rounded-2xl border border-teal-500/25 bg-gradient-to-br from-teal-400/20 to-teal-600/10 px-4 py-3 shadow-[0_12px_26px_-14px_rgba(0,181,173,0.6)] backdrop-blur-xl">
                          <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-300">
                            <span className="font-semibold text-slate-900 dark:text-white">You</span>
                            <span>• Campaign: {detail.campaignName || "—"}</span>
                            <span className="ml-auto">{fullTime(detail.sentAt)}</span>
                          </div>
                          <p className="mt-1.5 text-sm font-medium text-slate-900 dark:text-white">{detail.subject}</p>
                          {detail.hasBody ? (
                            <>
                              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-200">
                                {detail.body}
                              </p>
                              {detail.bodySource === "campaign_draft" && (
                                <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                                  The exact text was not saved for this older email. Showing the campaign draft.
                                </p>
                              )}
                            </>
                          ) : (
                            <p className="mt-1 text-xs italic text-slate-500 dark:text-slate-400">
                              The text of this email was not saved (it was sent before the Inbox existed).
                            </p>
                          )}
                          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                            {detail.opened ? "Opened" : "Not opened yet"}
                            {detail.clicked ? " • Link clicked" : ""}
                          </p>
                        </div>
                      </div>

                      {/* Replies and our answers */}
                      {thread.map((row) =>
                        row.kind === "reply" ? (
                          <div key={`r-${row.data.id}`} className="flex gap-3">
                            <Avatar name={nameOf(detail)} size="h-9 w-9 text-sm" />
                            <div className={`min-w-0 flex-1 rounded-2xl px-4 py-3 ${softPanel}`}>
                              <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-300">
                                <span className="font-semibold text-slate-900 dark:text-white">{nameOf(detail)}</span>
                                <span>• {row.data.from}</span>
                                <span className="ml-auto">{fullTime(row.data.repliedAt)}</span>
                              </div>
                              {row.data.hasText ? (
                                <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-100">
                                  {row.data.text}
                                </p>
                              ) : (
                                <p className="mt-1.5 text-xs italic text-slate-500 dark:text-slate-400">
                                  Reply received. The text could not be read from the mailbox.
                                </p>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div key={`o-${row.data.id}`} className="flex gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_6px_14px_-4px_rgba(0,181,173,0.75)]">
                              <Send className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1 rounded-2xl border border-teal-500/25 bg-gradient-to-br from-teal-400/20 to-teal-600/10 px-4 py-3 shadow-[0_12px_26px_-14px_rgba(0,181,173,0.6)] backdrop-blur-xl">
                              <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-600 dark:text-slate-300">
                                <span className="font-semibold text-slate-900 dark:text-white">
                                  You{row.data.sentBy ? ` (${row.data.sentBy})` : ""}
                                </span>
                                <span className="ml-auto">{fullTime(row.data.sentAt)}</span>
                              </div>
                              <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-100">
                                {row.data.text}
                              </p>
                            </div>
                          </div>
                        )
                      )}

                      {hasReplies && analysis && (
                        <div className="ml-12 space-y-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Reply analyzed: {INTENTS[detail.intent]?.label || "Other"}
                          </span>
                          {analysis.summary && (
                            <div className="flex items-start gap-3 rounded-2xl border border-violet-500/20 bg-violet-500/10 px-4 py-3">
                              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-500" />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-semibold text-slate-900 dark:text-white">AI Summary</p>
                                <p className="text-sm text-slate-700 dark:text-slate-200">{analysis.summary}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setDetailTab("ai")}
                                className="shrink-0 rounded-lg border border-violet-500/30 px-2.5 py-1 text-xs font-medium text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
                              >
                                View Details
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {!hasReplies && (
                        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-white/15 dark:text-slate-400">
                          {detail.status === "bounced"
                            ? "This email bounced, so there will be no reply."
                            : "No reply yet. When the lead answers, it appears here."}
                        </p>
                      )}
                    </div>
                  )}

                  {detailTab === "lead" && (
                    <div className="space-y-4">
                      {detail.lead ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Name" value={detail.lead.name} />
                          <Field label="Email" value={detail.lead.email} />
                          <Field label="Phone" value={detail.lead.phone} />
                          <Field label="Company" value={detail.lead.company} />
                          <Field label="Job title" value={detail.lead.jobTitle} />
                          <Field label="Location" value={detail.lead.location} />
                          <Field label="Industry" value={detail.lead.industry} />
                          <Field label="Company size" value={detail.lead.companySize} />
                          <Field label="Lead status" value={detail.lead.status} />
                          <Field label="Lead score" value={detail.lead.score != null ? `${detail.lead.score}/100` : ""} />
                        </div>
                      ) : (
                        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-white/15 dark:text-slate-400">
                          This email address is not saved as a lead in your CRM.
                        </p>
                      )}
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Campaign" value={detail.campaignName} />
                        <Field label="Sequence step" value={detail.step ? `Step ${detail.step}` : ""} />
                        <Field label="Sent" value={fullTime(detail.sentAt)} />
                        <Field label="Engagement" value={`${detail.opened ? "Opened" : "Not opened"}${detail.clicked ? ", clicked" : ""}`} />
                      </div>
                    </div>
                  )}

                  {detailTab === "ai" && (
                    <div className="space-y-3">
                      {analysis ? (
                        <>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Field label="Intent" value={INTENTS[detail.intent]?.label || "Other"} />
                            <Field label="Sentiment" value={analysis.sentiment} />
                          </div>
                          <Field label="Summary" value={analysis.summary} />
                          <Field label="Suggested action" value={analysis.suggestedAction} />
                          {analysis.rejectionReason && <Field label="Reason given" value={analysis.rejectionReason} />}
                        </>
                      ) : (
                        <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-white/15 dark:text-slate-400">
                          {hasReplies
                            ? "No AI analysis is available for this reply."
                            : "AI insights appear after the lead replies."}
                        </p>
                      )}
                      {hasReplies && detail.suggestedReply && (
                        <div className="rounded-xl border border-violet-500/20 bg-violet-500/10 px-4 py-3">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">Suggested reply</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{detail.suggestedReply}</p>
                          <button
                            type="button"
                            onClick={useSuggestion}
                            className="mt-2 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300"
                          >
                            Use this reply
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Answer box */}
                {hasReplies && (
                  <div className="border-t border-slate-900/10 px-4 py-3 dark:border-white/10">
                    <div className="mb-2 flex gap-4 text-sm font-medium">
                      <button
                        type="button"
                        onClick={() => setComposeTab("reply")}
                        className={composeTab === "reply" ? "text-[#00958e]" : "text-slate-500 dark:text-slate-400"}
                      >
                        Reply
                      </button>
                      <button
                        type="button"
                        onClick={() => setComposeTab("suggested")}
                        className={`inline-flex items-center gap-1 ${
                          composeTab === "suggested" ? "text-[#00958e]" : "text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        Suggested Reply <Sparkles className="h-3.5 w-3.5 text-violet-500" />
                      </button>
                    </div>
                    {composeTab === "suggested" ? (
                      <div className="rounded-xl border border-violet-500/20 bg-violet-500/10 px-3 py-2.5">
                        <p className="whitespace-pre-wrap text-sm text-slate-700 dark:text-slate-200">{detail.suggestedReply}</p>
                        <button
                          type="button"
                          onClick={useSuggestion}
                          className="mt-2 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700"
                        >
                          Use this reply
                        </button>
                      </div>
                    ) : (
                      <>
                        <textarea
                          ref={composerRef}
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          rows={4}
                          maxLength={5000}
                          placeholder="Type your reply..."
                          className={`w-full resize-none rounded-xl px-3 py-2 text-sm ${inputGlass}`}
                        />
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Sent from your connected mailbox as plain text · {draft.length}/5000
                          </span>
                          {draft && (
                            <button
                              type="button"
                              onClick={() => setDraft("")}
                              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400"
                            >
                              <X className="h-3 w-3" /> Clear
                            </button>
                          )}
                          <UptoButton
                            variant="primary"
                            className="ml-auto"
                            onClick={handleSend}
                            disabled={sending || !draft.trim()}
                          >
                            <Send className="mr-1.5 inline h-4 w-4" />
                            {sending ? "Sending..." : "Send Reply"}
                          </UptoButton>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </section>
        </div>
      )}
      </div>
    </UptoPage>
  );
};

export default Inbox;
