import React, { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Mail,
  MessageSquare,
  Clock,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { inboxService } from "@/services";

const InboxOverview = ({ darkMode = false }) => {
  const navigate = useNavigate();

  const [summary, setSummary] = useState({
    sent: 0,
    replied: 0,
    waiting: 0,
    bounced: 0,
    replyRate: 0,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);

  const fetchSummary = useCallback(async () => {
    try {
      setError(null);

      const response = await inboxService.summary();
      const data = response?.summary || response?.data?.summary || {};

      setSummary({
        sent: Number(data.sent) || 0,
        replied: Number(data.replied) || 0,
        waiting: Number(data.waiting) || 0,
        bounced: Number(data.bounced) || 0,
        replyRate: Number(data.replyRate) || 0,
      });

      setLastUpdated(new Date());
    } catch (err) {
      setError(err?.message || "Unable to load inbox analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();

    const interval = setInterval(fetchSummary, 30000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        fetchSummary();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange
      );
    };
  }, [fetchSummary]);

  const heading = darkMode ? "text-white" : "text-slate-900";
  const subtext = darkMode ? "text-slate-400" : "text-slate-500";
  const card = darkMode
    ? "bg-slate-900 border-slate-800"
    : "bg-white border-slate-100";

  const cards = [
    {
      label: "Emails Sent",
      value: summary.sent,
      icon: Mail,
      description: "Total campaign emails sent",
      filter: "all",
      accent: darkMode
        ? "bg-blue-900/30 text-blue-400"
        : "bg-blue-50 text-blue-600",
    },
    {
      label: "Replies",
      value: summary.replied,
      icon: MessageSquare,
      description: `${summary.replyRate}% reply rate`,
      filter: "replied",
      accent: darkMode
        ? "bg-emerald-900/30 text-emerald-400"
        : "bg-emerald-50 text-emerald-600",
    },
    {
      label: "Waiting",
      value: summary.waiting,
      icon: Clock,
      description: "Awaiting a response",
      filter: "waiting",
      accent: darkMode
        ? "bg-amber-900/30 text-amber-400"
        : "bg-amber-50 text-amber-600",
    },
    {
      label: "Bounced",
      value: summary.bounced,
      icon: AlertCircle,
      description: "Emails that bounced",
      filter: "bounced",
      accent: darkMode
        ? "bg-rose-900/30 text-rose-400"
        : "bg-rose-50 text-rose-600",
    },
  ];

  return (
    <div className={`rounded-2xl border p-5 sm:p-6 ${card}`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`text-base font-semibold ${heading}`}>
            Inbox Performance
          </h3>

          <p className={`mt-1 text-xs ${subtext}`}>
            Track your campaign email activity
            {lastUpdated &&
              ` · Updated at ${lastUpdated.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}`}
          </p>
        </div>

        <button
          type="button"
          onClick={fetchSummary}
          disabled={loading}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
            darkMode
              ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
      </div>

      {error && (
        <div
          className={`mb-4 rounded-xl border p-3 text-sm ${
            darkMode
              ? "border-rose-500/30 bg-rose-950/30 text-rose-300"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={fetchSummary}
            className="mt-1 font-semibold underline"
          >
            Try again
          </button>
        </div>
      )}

      {loading && !lastUpdated ? (
        <div className={`py-8 text-center text-sm ${subtext}`}>
          Loading inbox analytics...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.label}
                type="button"
                onClick={() =>
                  navigate(`/inbox?status=${item.filter}`)
                }
                className={`rounded-xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md ${
                  darkMode
                    ? "border-slate-700 bg-slate-800/50 hover:bg-slate-800"
                    : "border-slate-200 bg-slate-50/80 hover:bg-white"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-sm font-medium ${subtext}`}>
                    {item.label}
                  </span>

                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${item.accent}`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                </div>

                <p className={`mt-3 text-2xl font-bold ${heading}`}>
                  {item.value.toLocaleString("en-US")}
                </p>

                <p className={`mt-1 text-xs ${subtext}`}>
                  {item.description}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default InboxOverview;