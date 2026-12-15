// Inbox: Gmail-style mailbox for campaign emails. Folders + campaign labels on the left, the message
// list in the middle, and the open conversation (what we sent, the replies, engagement, AI analysis)
// on the right. Glass panels, soft 3D depth, light + dark mode, keyboard shortcuts, mobile friendly.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { inboxService, campaignService } from "@/services";
import { useUptoStyles, UptoPage, UptoSpinner, UptoError } from "@/components/UI/UptoHooks";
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
  MailX,
  Tag,
  CornerUpLeft,
  Circle,
  X,
  Timer,
} from "lucide-react";
import { toast } from "sonner";

const PAGE_SIZE = 20;
const REFRESH_MS = 30000;
const TEAL = "#00b5ad";

const FOLDERS = [
  { key: "all", label: "All mail", icon: InboxIcon, count: "sent" },
  { key: "replied", label: "Replied", icon: MessageSquareReply, count: "replied" },
  { key: "waiting", label: "Waiting", icon: Clock, count: "waiting" },
  { key: "bounced", label: "Bounced", icon: MailX, count: "bounced" },
];
const SORTS = [
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
  { key: "replies", label: "Latest reply" },
];

const STATUS_STYLE = {
  replied: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  waiting: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
  bounced: "bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-rose-500/25",
};
const STATUS_LABEL = { replied: "Replied", waiting: "Waiting", bounced: "Bounced" };

const INTENT_STYLE = {
  INTERESTED: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  MEETING_REQUEST: "bg-blue-500/10 text-blue-600 dark:text-blue-400 ring-blue-500/25",
  QUESTION: "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/25",
  NOT_INTERESTED: "bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-rose-500/25",
  OUT_OF_OFFICE: "bg-slate-500/10 text-slate-600 dark:text-slate-300 ring-slate-500/25",
};

// Glass surfaces. `glass` = a panel, `glassSoft` = a lighter tile inside a panel.
const glass =
  "border border-white/70 bg-white/55 backdrop-blur-2xl shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_18px_50px_-12px_rgba(15,23,42,0.18),0_4px_14px_-4px_rgba(15,23,42,0.08)] " +
  "dark:border-white/10 dark:bg-white/[0.045] dark:shadow-[0_1px_0_rgba(255,255,255,0.06)_inset,0_24px_60px_-14px_rgba(0,0,0,0.65),0_4px_16px_-4px_rgba(0,0,0,0.4)]";
const glassSoft =
  "border border-white/70 bg-white/60 backdrop-blur-xl shadow-[0_8px_24px_-10px_rgba(15,23,42,0.18)] dark:border-white/10 dark:bg-white/[0.05] dark:shadow-[0_8px_24px_-10px_rgba(0,0,0,0.6)]";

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

const displayName = (item) => item.leadName || item.recipient;
const hashOf = (str) => [...String(str || "")].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const initialsOf = (item) => {
  const base = (item.leadName || item.recipient || "?").replace(/@.*/, "").trim();
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  const out = parts.length > 1 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return out.toUpperCase();
};

const toDate = (value) => {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
// Gmail style: time today, "12 Dec" this year, full date otherwise.
const formatShort = (value) => {
  const d = toDate(value);
  if (!d) return "";
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const formatFull = (value) => {
  const d = toDate(value);
  return d ? d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";
};
const formatAgo = (value) => {
  const d = toDate(value);
  if (!d) return "";
  const min = Math.floor((Date.now() - d.getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return days < 7 ? `${days}d ago` : formatShort(value);
};
const formatHours = (h) => {
  if (h == null) return "—";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace(/\.0$/, "")}h`;
  return `${Math.round(h / 24)}d`;
};

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- small building blocks ----------

// Card that tilts toward the pointer (CSS perspective). No re-renders: it writes the transform directly.
const Tilt = ({ children, className = "", max = 7 }) => {
  const ref = useRef(null);
  const move = (e) => {
    if (!ref.current || prefersReducedMotion()) return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    ref.current.style.transform = `perspective(700px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg) translateZ(0)`;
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
  const w = 88;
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
      {values.length > 1 && <path d={`${line} L${w} ${h} L0 ${h} Z`} fill={`url(#${id})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const StatTile = ({ icon: Icon, label, value, hint, color, spark }) => (
  <Tilt className={`group rounded-2xl p-4 ${glass}`}>
    <div
      className="pointer-events-none absolute inset-0 rounded-2xl opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      style={{ background: `radial-gradient(220px circle at var(--gx,50%) var(--gy,0%), ${color}26, transparent 70%)` }}
    />
    <div className="relative flex items-center justify-between gap-3" style={{ transform: "translateZ(24px)" }}>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <Icon className="h-3.5 w-3.5" style={{ color }} />
          {label}
        </p>
        <p className="mt-1 text-2xl font-semibold sm:text-[28px] leading-none tracking-tight text-slate-900 dark:text-white">{value}</p>
        {hint && <p className="mt-1.5 truncate text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
      {spark && spark.length > 1 && <Spark values={spark} color={color} />}
    </div>
  </Tilt>
);

const Avatar = ({ item, size = 40 }) => {
  const [a, b] = AVATAR_TONES[hashOf(item.recipient) % AVATAR_TONES.length];
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white shadow-[0_4px_10px_-2px_rgba(15,23,42,0.35),inset_0_1px_0_rgba(255,255,255,0.35)]"
      style={{ width: size, height: size, fontSize: size * 0.36, background: `linear-gradient(145deg, ${a}, ${b})` }}
    >
      {initialsOf(item)}
    </span>
  );
};

const StatusChip = ({ status }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATUS_STYLE[status] || STATUS_STYLE.waiting}`}>
    {STATUS_LABEL[status] || status}
  </span>
);

const FolderButton = ({ active, icon: Icon, label, count, unread, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`group flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-left text-sm transition ${
      active
        ? "bg-[#00b5ad]/15 font-semibold text-teal-700 shadow-[inset_0_0_0_1px_rgba(0,181,173,0.30)] dark:text-teal-300"
        : "text-slate-600 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/5"
    }`}
  >
    <Icon className="h-4 w-4 shrink-0" />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {unread > 0 && <span className="rounded-full bg-[#00b5ad] px-1.5 text-[10px] font-bold leading-4 text-white">{unread}</span>}
    <span className={`text-xs tabular-nums ${active ? "" : "text-slate-400 dark:text-slate-500"}`}>{count}</span>
  </button>
);

const ReplyAnalysis = ({ analysis }) => {
  if (!analysis || !(analysis.intent || analysis.summary || analysis.suggestedAction)) return null;
  return (
    <div className="mt-3 rounded-xl border border-violet-500/20 bg-gradient-to-br from-violet-500/10 to-fuchsia-500/5 p-3.5">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-300">
        <Sparkles className="h-3.5 w-3.5" /> AI reply analysis
        {analysis.intent && (
          <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${INTENT_STYLE[analysis.intent] || INTENT_STYLE.OUT_OF_OFFICE}`}>
            {String(analysis.intent).replaceAll("_", " ")}
          </span>
        )}
      </p>
      <dl className="space-y-1 text-sm text-slate-700 dark:text-slate-300">
        {analysis.sentiment && (
          <div>
            <dt className="inline font-semibold">Sentiment: </dt>
            <dd className="inline">{String(analysis.sentiment)}</dd>
          </div>
        )}
        {analysis.summary && (
          <div>
            <dt className="inline font-semibold">Summary: </dt>
            <dd className="inline">{String(analysis.summary)}</dd>
          </div>
        )}
        {analysis.suggestedAction && (
          <div>
            <dt className="inline font-semibold">Suggested action: </dt>
            <dd className="inline">{String(analysis.suggestedAction)}</dd>
          </div>
        )}
      </dl>
    </div>
  );
};

// Sent -> opened -> clicked -> replied, as a horizontal track.
const Journey = ({ item }) => {
  const bounced = item.status === "bounced";
  const steps = [
    { key: "sent", label: "Sent", done: true, at: item.sentAt, icon: Send },
    { key: "opened", label: "Opened", done: item.opened || item.clicked || item.replyCount > 0, icon: MailOpen },
    { key: "clicked", label: "Clicked", done: item.clicked, icon: MousePointerClick },
    bounced
      ? { key: "bounced", label: "Bounced", done: true, bad: true, icon: MailX }
      : { key: "replied", label: "Replied", done: item.replyCount > 0, at: item.lastReplyAt, icon: MessageSquareReply },
  ];
  return (
    <ol className="flex items-start">
      {steps.map((st, i) => {
        const Icon = st.icon;
        return (
          <li key={st.key} className="relative flex flex-1 flex-col items-center text-center">
            {i > 0 && (
              <span
                className={`absolute right-1/2 top-[17px] h-0.5 w-full ${
                  st.done ? (st.bad ? "bg-rose-400/70" : "bg-[#00b5ad]/70") : "bg-slate-300/60 dark:bg-white/10"
                }`}
              />
            )}
            <span
              className={`relative z-10 flex h-9 w-9 items-center justify-center rounded-full transition ${
                st.done
                  ? st.bad
                    ? "bg-gradient-to-br from-rose-400 to-rose-600 text-white shadow-[0_6px_14px_-4px_rgba(244,63,94,0.7)]"
                    : "bg-gradient-to-br from-teal-400 to-[#00b5ad] text-white shadow-[0_6px_14px_-4px_rgba(0,181,173,0.75)]"
                  : "bg-slate-200/70 text-slate-400 dark:bg-white/10 dark:text-slate-500"
              }`}
            >
              <Icon className="h-4 w-4" />
            </span>
            <span className={`mt-1.5 text-xs font-medium ${st.done ? "text-slate-800 dark:text-slate-100" : "text-slate-400 dark:text-slate-500"}`}>{st.label}</span>
            {st.at && <span className="text-[10px] text-slate-400">{formatShort(st.at)}</span>}
          </li>
        );
      })}
    </ol>
  );
};

// ---------- page ----------

const Inbox = () => {
  const s = useUptoStyles();
  const [searchParams] = useSearchParams();
  const initialStatus = FOLDERS.some((f) => f.key === searchParams.get("status")) ? searchParams.get("status") : "all";

  const [status, setStatus] = useState(initialStatus);
  const [campaignId, setCampaignId] = useState(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [sort, setSort] = useState("newest");
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState({ items: [], pagination: { total: 0, page: 1, pages: 1 }, summary: {}, campaigns: [], trend: [], medianReplyHours: null });
  const [campaignNames, setCampaignNames] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [replyDetectionOn, setReplyDetectionOn] = useState(true);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [mobileDetail, setMobileDetail] = useState(false);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const reqId = useRef(0);
  const readDone = useRef(new Set());

  const { items, pagination, summary } = data;

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Campaign names for the labels.
  useEffect(() => {
    let cancelled = false;
    campaignService
      .list({ limit: 100 })
      .then((res) => {
        if (cancelled) return;
        const map = {};
        (Array.isArray(res?.items) ? res.items : []).forEach((c) => (map[c.id] = c.name));
        setCampaignNames(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      const mine = ++reqId.current;
      if (!silent) setLoading(true);
      try {
        const res = await inboxService.list({
          status,
          campaignId: campaignId || undefined,
          q: q || undefined,
          unread: unreadOnly ? 1 : undefined,
          sort,
          page,
          limit: PAGE_SIZE,
        });
        if (mine !== reqId.current) return;
        setData({
          items: Array.isArray(res?.items) ? res.items : [],
          pagination: res?.pagination || { total: 0, page: 1, pages: 1 },
          summary: res?.summary || {},
          campaigns: Array.isArray(res?.campaigns) ? res.campaigns : [],
          trend: Array.isArray(res?.trend) ? res.trend : [],
          medianReplyHours: res?.medianReplyHours ?? null,
        });
        setReplyDetectionOn(res?.replyDetection?.enabled !== false);
        setError("");
      } catch (err) {
        if (mine === reqId.current && !silent) setError(err?.message || "Could not load the inbox.");
      } finally {
        if (mine === reqId.current && !silent) setLoading(false);
      }
    },
    [status, campaignId, q, unreadOnly, sort, page]
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => {
      if (!document.hidden) load({ silent: true });
    }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  // Keep the selection valid; on wide screens open the first email automatically.
  useEffect(() => {
    if (!items.length) {
      setSelectedId(null);
      setDetail(null);
      return;
    }
    if (!items.some((i) => i.id === selectedId)) {
      if (typeof window !== "undefined" && window.innerWidth >= 1024) setSelectedId(items[0].id);
      else setSelectedId(null);
    }
  }, [items, selectedId]);

  const markReadLocally = useCallback((id) => {
    setData((d) => {
      const target = d.items.find((i) => i.id === id);
      if (!target || !target.unread) return d;
      return {
        ...d,
        items: d.items.map((i) => (i.id === id ? { ...i, unread: false } : i)),
        summary: { ...d.summary, unread: Math.max(0, (d.summary.unread || 0) - 1) },
        campaigns: d.campaigns.map((c) => (c.id === target.campaignId ? { ...c, unread: Math.max(0, (c.unread || 0) - 1) } : c)),
      };
    });
  }, []);

  const loadDetail = useCallback(
    async (id) => {
      if (!id) return;
      setDetailLoading(true);
      try {
        const full = await inboxService.get(id);
        setDetail(full);
        if (full?.replyCount > 0 && !readDone.current.has(id) && typeof inboxService.markRead === "function") {
          readDone.current.add(id);
          inboxService
            .markRead(id)
            .then(() => markReadLocally(id))
            .catch(() => readDone.current.delete(id));
        }
      } catch (err) {
        toast.error(err?.message || "Could not open this email.");
      } finally {
        setDetailLoading(false);
      }
    },
    [markReadLocally]
  );

  useEffect(() => {
    setDetail(null);
    if (selectedId) loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const selected = useMemo(() => items.find((i) => i.id === selectedId) || null, [items, selectedId]);
  const shown = detail && detail.id === selectedId ? detail : selected;

  const openItem = (id) => {
    setSelectedId(id);
    setMobileDetail(true);
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await inboxService.sync();
      if (res?.alreadyRunning) toast.info("A check is already running.");
      else toast.success(res?.recorded ? `${res.recorded} new repl${res.recorded === 1 ? "y" : "ies"} found.` : "No new replies.");
      await load({ silent: true });
      if (selectedId) loadDetail(selectedId);
    } catch (err) {
      toast.error(err?.message || "Could not check for replies.");
    } finally {
      setSyncing(false);
    }
  };

  // Keyboard: j/k (or arrows) move, Enter opens, Esc goes back, / searches.
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else setMobileDetail(false);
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
      } else if (e.key === "Enter" && idx >= 0) {
        setMobileDetail(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, selectedId]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-id="${selectedId}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const pickFolder = (key) => {
    setStatus(key);
    setPage(1);
  };
  const pickCampaign = (id) => {
    setCampaignId((cur) => (cur === id ? null : id));
    setPage(1);
  };

  const noEmailsAtAll = !loading && !error && (summary.sent || 0) === 0 && !q && !campaignId;
  const total = pagination.total || 0;
  const from = total ? (pagination.page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(total, pagination.page * PAGE_SIZE);
  const sentSpark = data.trend.map((d) => d.sent);
  const replySpark = data.trend.map((d) => d.replied);
  const labelName = (c) => campaignNames[c.id] || `Campaign #${c.id}`;

  const searchBox = (
    <label
      className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm shadow-[inset_0_1px_2px_rgba(15,23,42,0.08)] ring-1 ring-inset ring-slate-900/5 focus-within:ring-2 focus-within:ring-[#00b5ad]/50 dark:ring-white/10 ${
        s.darkMode ? "bg-black/20" : "bg-white/70"
      }`}
    >
      <Search className="h-4 w-4 shrink-0 text-slate-400" />
      <input
        ref={searchRef}
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Search name, company, email, subject   ( / )"
        className="min-w-0 flex-1 bg-transparent text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
      />
      {searchInput && (
        <button type="button" onClick={() => setSearchInput("")} aria-label="Clear search" className="text-slate-400 hover:text-slate-600">
          <X className="h-4 w-4" />
        </button>
      )}
    </label>
  );

  // ----- list pane -----
  const listPane = (
    <section className="flex min-h-0 min-w-0 flex-col">
      <div className="space-y-2.5 border-b border-slate-900/5 p-3 dark:border-white/10">
        {searchBox}
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2">
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              aria-label="Sort"
              className="rounded-full border-0 bg-slate-900/5 px-2.5 py-1 text-xs font-medium text-slate-700 outline-none dark:bg-white/10 dark:text-slate-200"
            >
              {SORTS.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                setUnreadOnly((v) => !v);
                setPage(1);
              }}
              className={`rounded-full px-2.5 py-1 font-medium transition ${
                unreadOnly ? "bg-[#00b5ad] text-white shadow-[0_4px_10px_-3px_rgba(0,181,173,0.7)]" : "bg-slate-900/5 text-slate-700 hover:bg-slate-900/10 dark:bg-white/10 dark:text-slate-200"
              }`}
            >
              Unread{summary.unread ? ` · ${summary.unread}` : ""}
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="tabular-nums">{total ? `${from}–${to} of ${total}` : "0"}</span>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Newer"
              className="rounded-full p-1 hover:bg-slate-900/5 disabled:opacity-30 dark:hover:bg-white/10"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!pagination.hasMore}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Older"
              className="rounded-full p-1 hover:bg-slate-900/5 disabled:opacity-30 dark:hover:bg-white/10"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-2" style={{ perspective: 900 }}>
        {loading && !items.length ? (
          <UptoSpinner label="Loading emails..." />
        ) : !items.length ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 text-center">
            <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-900/5 dark:bg-white/10">
              <InboxIcon className="h-7 w-7 text-slate-400" />
            </span>
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">Nothing here</p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">No emails match these filters.</p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {items.map((item) => {
              const active = item.id === selectedId;
              const unread = Boolean(item.unread);
              return (
                <li key={item.id} data-id={item.id}>
                  <button
                    type="button"
                    onClick={() => openItem(item.id)}
                    className={`relative flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left transition-all duration-200 ${
                      active
                        ? "translate-x-1 border border-[#00b5ad]/40 bg-white/90 shadow-[0_14px_30px_-12px_rgba(0,181,173,0.55),0_2px_6px_rgba(15,23,42,0.08)] dark:bg-white/10"
                        : "border border-transparent hover:-translate-y-px hover:bg-white/60 hover:shadow-[0_8px_20px_-10px_rgba(15,23,42,0.25)] dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    {unread && <span className="absolute left-0.5 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-[#00b5ad] shadow-[0_0_8px_#00b5ad]" />}
                    <Avatar item={item} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`truncate text-sm ${unread ? "font-bold text-slate-900 dark:text-white" : "font-medium text-slate-700 dark:text-slate-200"}`}>
                          {displayName(item)}
                        </span>
                        <span className={`shrink-0 text-[11px] tabular-nums ${unread ? "font-semibold text-[#00b5ad]" : "text-slate-400"}`}>
                          {formatShort(item.lastReplyAt || item.sentAt)}
                        </span>
                      </span>
                      <span className={`block truncate text-[13px] ${unread ? "font-semibold text-slate-800 dark:text-slate-100" : "text-slate-600 dark:text-slate-300"}`}>
                        {item.subject}
                      </span>
                      <span className="block truncate text-xs text-slate-400 dark:text-slate-500">
                        {item.replies?.[item.replies.length - 1]?.text || item.bodyPreview || "No preview"}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <StatusChip status={item.status} />
                        {item.replyCount > 1 && <span className="text-[11px] text-slate-400">{item.replyCount} replies</span>}
                        {item.opened && <MailOpen className="h-3.5 w-3.5 text-sky-500" title="Opened" />}
                        {item.clicked && <MousePointerClick className="h-3.5 w-3.5 text-violet-500" title="Clicked a link" />}
                        {item.campaignName && (
                          <span className="inline-flex max-w-[9rem] items-center gap-1 truncate rounded-full bg-slate-900/5 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-white/10 dark:text-slate-400">
                            <Tag className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">{campaignNames[item.campaignId] || item.campaignName}</span>
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );

  // ----- reading pane -----
  const readingPane = (
    <section className="flex min-h-0 min-w-0 flex-col">
      {!shown ? (
        <div className="flex h-full min-h-[320px] flex-col items-center justify-center px-6 text-center">
          <span className="mb-4 flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-400/25 to-sky-400/15 shadow-[0_20px_40px_-16px_rgba(0,181,173,0.6)]">
            <MailOpen className="h-9 w-9 text-[#00b5ad]" />
          </span>
          <p className="text-base font-semibold text-slate-800 dark:text-slate-100">Select an email to read</p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Use <kbd className="rounded bg-slate-900/10 px-1.5 dark:bg-white/10">j</kbd> / <kbd className="rounded bg-slate-900/10 px-1.5 dark:bg-white/10">k</kbd> to move,{" "}
            <kbd className="rounded bg-slate-900/10 px-1.5 dark:bg-white/10">/</kbd> to search.
          </p>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={shown.id}
            initial={{ opacity: 0, y: 10, rotateX: 2 }}
            animate={{ opacity: 1, y: 0, rotateX: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex items-start gap-3 border-b border-slate-900/5 px-4 py-3 dark:border-white/10 sm:px-6">
              <button
                type="button"
                onClick={() => setMobileDetail(false)}
                aria-label="Back to list"
                className="mt-0.5 rounded-full p-1.5 hover:bg-slate-900/5 dark:hover:bg-white/10 lg:hidden"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold leading-snug text-slate-900 dark:text-white sm:text-xl">{shown.subject}</h2>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <StatusChip status={shown.status} />
                  {shown.campaignName && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/5 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-white/10 dark:text-slate-300">
                      <Tag className="h-3 w-3" />
                      {campaignNames[shown.campaignId] || shown.campaignName}
                      {shown.step ? ` · step ${shown.step}` : ""}
                    </span>
                  )}
                </div>
              </div>
              <a
                href={`mailto:${shown.recipient}?subject=${encodeURIComponent(`Re: ${shown.subject}`)}`}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-b from-teal-400 to-[#00b5ad] px-4 py-2 text-sm font-semibold text-white shadow-[0_10px_20px_-8px_rgba(0,181,173,0.9),inset_0_1px_0_rgba(255,255,255,0.4)] transition hover:-translate-y-0.5 active:translate-y-0"
              >
                <CornerUpLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Reply</span>
              </a>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
              {/* sender card */}
              <div className={`flex flex-wrap items-center gap-3 rounded-2xl p-3.5 ${glassSoft}`}>
                <Avatar item={shown} size={46} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{displayName(shown)}</p>
                  <p className="truncate text-xs text-slate-500 dark:text-slate-400">&lt;{shown.recipient}&gt;</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {shown.company && (
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-3.5 w-3.5" />
                        {shown.company}
                      </span>
                    )}
                    {shown.jobTitle && (
                      <span className="inline-flex items-center gap-1">
                        <Briefcase className="h-3.5 w-3.5" />
                        {shown.jobTitle}
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className={`rounded-2xl px-3 pb-3 pt-4 ${glassSoft}`}>
                <Journey item={shown} />
              </div>

              {/* thread */}
              <div className="space-y-4">
                <article className="ml-auto max-w-[92%] sm:max-w-[85%]">
                  <p className="mb-1 mr-1 text-right text-[11px] text-slate-400">You · {formatFull(shown.sentAt)}</p>
                  <div className="rounded-2xl rounded-tr-md bg-gradient-to-br from-teal-400/90 to-[#00a39b] p-4 text-sm leading-relaxed text-white shadow-[0_16px_30px_-14px_rgba(0,181,173,0.8),inset_0_1px_0_rgba(255,255,255,0.35)]">
                    {detailLoading && !shown.body ? (
                      <span className="opacity-80">Loading…</span>
                    ) : shown.body ? (
                      <p className="whitespace-pre-wrap break-words">{shown.body}</p>
                    ) : (
                      <p className="italic opacity-80">The body of this email was not saved.</p>
                    )}
                  </div>
                </article>

                {(shown.replies || []).map((r) => (
                  <article key={r.id} className="max-w-[92%] sm:max-w-[85%]">
                    <p className="mb-1 ml-1 text-[11px] text-slate-400">
                      {displayName(shown)} · {formatFull(r.repliedAt)}
                    </p>
                    <div className={`rounded-2xl rounded-tl-md p-4 text-sm leading-relaxed text-slate-800 dark:text-slate-100 ${glass}`}>
                      {r.subject && <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">{r.subject}</p>}
                      {r.text ? (
                        <p className="whitespace-pre-wrap break-words">{r.text}</p>
                      ) : (
                        <p className="italic text-slate-400">A reply was received but its text could not be read.</p>
                      )}
                      <ReplyAnalysis analysis={r.analysis} />
                    </div>
                  </article>
                ))}

                {shown.status === "waiting" && (
                  <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-slate-400">
                    <Circle className="h-2.5 w-2.5 animate-pulse fill-amber-400 text-amber-400" />
                    No reply yet. Sent {formatAgo(shown.sentAt)}.
                  </p>
                )}
                {shown.status === "bounced" && (
                  <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-rose-500">
                    <MailX className="h-3.5 w-3.5" /> This email bounced. The address may be wrong.
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      )}
    </section>
  );

  return (
    <UptoPage>
      {/* ambient glass backdrop */}
      <div className="pointer-events-none fixed inset-0 -z-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-24 top-10 h-96 w-96 rounded-full bg-teal-400/25 blur-3xl dark:bg-teal-500/15" />
        <div className="absolute right-0 top-1/3 h-[28rem] w-[28rem] rounded-full bg-sky-400/20 blur-3xl dark:bg-indigo-500/15" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-fuchsia-300/20 blur-3xl dark:bg-fuchsia-500/10" />
      </div>

      <div className="relative z-10 pt-6 md:pt-8">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white md:text-3xl">
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-[#00a39b] shadow-[0_12px_24px_-8px_rgba(0,181,173,0.8),inset_0_1px_0_rgba(255,255,255,0.4)]">
                <InboxIcon className="h-5 w-5 text-white" />
              </span>
              Inbox
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Every campaign email sent to HR, and the replies that came back.</p>
          </div>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-b from-teal-400 to-[#00b5ad] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_12px_24px_-10px_rgba(0,181,173,0.95),inset_0_1px_0_rgba(255,255,255,0.4)] transition hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Checking..." : "Check for replies"}
          </button>
        </div>

        {!replyDetectionOn && (
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 backdrop-blur-xl dark:text-amber-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Reply detection is not connected, so replies cannot appear yet. Set SMTP_USER and SMTP_PASS (a Gmail App Password) in backend/.env and
              restart the backend.
            </span>
          </div>
        )}

        <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <StatTile icon={Send} label="Emails sent" value={summary.sent ?? 0} color="#14b8a6" spark={sentSpark} hint="last 14 days" />
          <StatTile icon={MessageSquareReply} label="Replied" value={summary.replied ?? 0} color="#10b981" spark={replySpark} hint={summary.unread ? `${summary.unread} unread` : "all read"} />
          <StatTile icon={Clock} label="Waiting for reply" value={summary.waiting ?? 0} color="#f59e0b" hint={summary.bounced ? `${summary.bounced} bounced` : undefined} />
          <StatTile
            icon={TrendingUp}
            label="Reply rate"
            value={`${summary.replyRate ?? 0}%`}
            color="#3b82f6"
            hint={data.medianReplyHours != null ? `median reply ${formatHours(data.medianReplyHours)}` : undefined}
          />
        </div>

        {error && <UptoError error={error} onRetry={() => load()} />}

        {noEmailsAtAll ? (
          <div className={`rounded-3xl p-12 text-center ${glass}`}>
            <InboxIcon className="mx-auto mb-3 h-10 w-10 text-slate-400" />
            <p className="text-lg font-semibold text-slate-900 dark:text-white">No campaign emails yet</p>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Emails sent from a campaign show up here, together with any replies.</p>
          </div>
        ) : (
          <div
            className={`grid h-[calc(100vh-17rem)] min-h-[560px] overflow-hidden rounded-3xl lg:grid-cols-[210px_minmax(300px,380px)_minmax(0,1fr)] ${glass}`}
            style={{ transform: "perspective(1600px) rotateX(0.4deg)", transformOrigin: "top center" }}
          >
            {/* folders + labels */}
            <aside className="hidden min-h-0 flex-col gap-1 overflow-y-auto border-r border-slate-900/5 p-3 dark:border-white/10 lg:flex">
              <p className="px-3.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Folders</p>
              {FOLDERS.map((f) => (
                <FolderButton
                  key={f.key}
                  active={status === f.key}
                  icon={f.icon}
                  label={f.label}
                  count={summary[f.count] ?? 0}
                  unread={f.key === "replied" ? summary.unread : 0}
                  onClick={() => pickFolder(f.key)}
                />
              ))}
              {data.campaigns.length > 0 && (
                <>
                  <p className="px-3.5 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Campaigns</p>
                  {data.campaigns.map((c) => (
                    <FolderButton key={c.id} active={campaignId === c.id} icon={Tag} label={labelName(c)} count={c.count} unread={c.unread} onClick={() => pickCampaign(c.id)} />
                  ))}
                </>
              )}
              {data.medianReplyHours != null && (
                <div className={`mt-auto rounded-2xl p-3 text-xs text-slate-500 dark:text-slate-400 ${glassSoft}`}>
                  <p className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <Timer className="h-3.5 w-3.5 text-[#00b5ad]" /> Median reply time
                  </p>
                  <p className="mt-1 text-xl font-semibold text-slate-900 dark:text-white">{formatHours(data.medianReplyHours)}</p>
                </div>
              )}
            </aside>

            {/* mobile folder strip */}
            <div className={`${mobileDetail ? "hidden" : "flex"} gap-1.5 overflow-x-auto border-b border-slate-900/5 p-2 dark:border-white/10 lg:hidden`} style={{ gridColumn: "1 / -1" }}>
              {FOLDERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => pickFolder(f.key)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${
                    status === f.key ? "bg-[#00b5ad] text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-slate-300"
                  }`}
                >
                  {f.label} · {summary[f.count] ?? 0}
                </button>
              ))}
            </div>

            <div className={`${mobileDetail ? "hidden" : "flex"} min-h-0 flex-col border-r border-slate-900/5 dark:border-white/10 lg:flex`}>{listPane}</div>
            <div className={`${mobileDetail ? "flex" : "hidden"} min-h-0 flex-col lg:flex`}>{readingPane}</div>
          </div>
        )}
      </div>
    </UptoPage>
  );
};

export default Inbox;
