import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Sparkles,
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  Clock,
  Layers,
  Target,
  Activity,
} from "lucide-react";

const CATEGORY_TABS = [
  { id: "all", label: "All" },
  { id: "leads", label: "Leads" },
  { id: "pipeline", label: "Pipeline" },
  { id: "growth", label: "Growth" },
  { id: "activity", label: "Activity" },
];

const formatCurrencyCompact = (value) => {
  const num = Number(value) || 0;
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(1)}k`;
  return `$${Math.round(num).toLocaleString("en-US")}`;
};

const formatGeneratedTime = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

export default function AIInsightsPanel({
  insightsData = null,
  darkMode = false,
  refreshing = false,
  error = null,
  onRefresh,
}) {
  const navigate = useNavigate();
  const [activeCategory, setActiveCategory] = useState("all");

  const insights = Array.isArray(insightsData?.insights) ? insightsData.insights : [];
  const summary = insightsData?.summary || "";
  const metrics = insightsData?.metrics || null;
  const source = insightsData?.source || "rules";
  const generatedAt = insightsData?.generatedAt || null;

  const availableCategories = useMemo(() => {
    const present = new Set(insights.map((item) => item.category).filter(Boolean));
    return CATEGORY_TABS.filter((tab) => tab.id === "all" || present.has(tab.id));
  }, [insights]);

  const filteredInsights = useMemo(() => {
    if (activeCategory === "all") return insights;
    return insights.filter((item) => item.category === activeCategory);
  }, [insights, activeCategory]);

  const heading = darkMode ? "text-white" : "text-slate-900";
  const subtext = darkMode ? "text-slate-400" : "text-slate-500";
  const body = darkMode ? "text-slate-300" : "text-slate-600";
  const card = darkMode ? "bg-slate-900 border-slate-800" : "bg-white border-slate-100";
  const subtleBox = darkMode ? "bg-slate-800/50 border-slate-700/60" : "bg-slate-50/80 border-slate-200/70";
  const sourcePill =
    source === "gemini"
      ? darkMode
        ? "bg-teal-900/50 text-teal-300 border-teal-700/50"
        : "bg-teal-50 text-teal-700 border-teal-200"
      : darkMode
      ? "bg-slate-800 text-slate-300 border-slate-700"
      : "bg-slate-100 text-slate-700 border-slate-200";

  const quickStats = useMemo(() => {
    if (!metrics) return [];
    const items = [];
    if (typeof metrics.qualifiedRate === "number") {
      items.push({
        label: "Qualified Rate",
        value: `${metrics.qualifiedRate}%`,
        icon: Target,
      });
    }
    if (metrics.deals && metrics.deals.activeValue > 0) {
      items.push({
        label: "Active Pipeline",
        value: formatCurrencyCompact(metrics.deals.activeValue),
        icon: Layers,
      });
    }
    if (typeof metrics.growthPct === "number" && (metrics.newLeads7d > 0 || metrics.newLeadsPrev7d > 0)) {
      items.push({
        label: "7-Day Growth",
        value: `${metrics.growthPct > 0 ? "+" : ""}${metrics.growthPct}%`,
        icon: TrendingUp,
      });
    }
    if (typeof metrics.highScoreUncontacted === "number" && metrics.highScoreUncontacted > 0) {
      items.push({
        label: "Hot Uncontacted",
        value: String(metrics.highScoreUncontacted),
        icon: Activity,
      });
    }
    return items.slice(0, 4);
  }, [metrics]);

  return (
    <div className={`rounded-2xl p-5 sm:p-6 md:p-8 border ${card}`}>
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`text-base font-semibold ${heading}`}>
              What your data is telling you
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${sourcePill}`}
            >
              <Sparkles className="h-3 w-3" />
              {source === "gemini" ? "Gemini AI" : "Smart Rules"}
            </span>
          </div>
          {generatedAt && (
            <p className={`mt-1 flex items-center gap-1 text-xs ${subtext}`}>
              <Clock className="h-3 w-3" />
              Updated at {formatGeneratedTime(generatedAt)}
            </p>
          )}
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className={`inline-flex items-center justify-center gap-1.5 self-start sm:self-auto rounded-xl border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
              darkMode
                ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing..." : "Refresh insights"}
          </button>
        )}
      </div>

      {/* Executive Summary */}
      {summary && (
        <div
          className={`mb-5 rounded-xl border p-4 ${
            darkMode
              ? "border-teal-500/20 bg-teal-950/25 text-teal-100"
              : "border-teal-200/70 bg-teal-50/70 text-teal-950"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#00b5ad]" />
            <p className="text-sm leading-relaxed">{summary}</p>
          </div>
        </div>
      )}

      {/* Business Metric Pills */}
      {quickStats.length > 0 && (
        <div className="mb-5 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {quickStats.map((stat) => {
            const StatIcon = stat.icon;
            return (
              <div
                key={stat.label}
                className={`rounded-xl border px-3 py-2.5 ${subtleBox}`}
              >
                <div className={`flex items-center gap-1.5 text-[11px] font-medium ${subtext}`}>
                  <StatIcon className="h-3.5 w-3.5 text-[#00b5ad]" />
                  <span>{stat.label}</span>
                </div>
                <div className={`mt-1 text-base font-semibold ${heading}`}>
                  {stat.value}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Category Filters */}
      {availableCategories.length > 2 && (
        <div className="mb-4 flex flex-wrap gap-1.5">
          {availableCategories.map((tab) => {
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  active
                    ? "bg-[#00b5ad] text-white"
                    : darkMode
                    ? "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Error State */}
      {error && (
        <div
          className={`mb-4 flex items-center justify-between gap-3 rounded-xl border p-3 text-xs ${
            darkMode
              ? "border-rose-500/30 bg-rose-950/30 text-rose-200"
              : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          <span>{error}</span>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="font-semibold underline underline-offset-2"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Insights List */}
      {filteredInsights.length === 0 ? (
        <p className={`text-sm ${subtext}`}>No insights available for this category yet.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredInsights.map((ins, i) => {
            const Icon =
              ins.type === "positive"
                ? TrendingUp
                : ins.type === "warning"
                ? AlertTriangle
                : Sparkles;

            const accent =
              ins.type === "positive"
                ? darkMode
                  ? "bg-emerald-900/30 text-emerald-400"
                  : "bg-emerald-50 text-emerald-600"
                : ins.type === "warning"
                ? darkMode
                  ? "bg-amber-900/30 text-amber-400"
                  : "bg-amber-50 text-amber-600"
                : darkMode
                ? "bg-blue-900/30 text-blue-400"
                : "bg-blue-50 text-blue-600";

            const priorityBadge =
              ins.priority === "high"
                ? darkMode
                  ? "bg-rose-950/50 text-rose-300 border-rose-500/30"
                  : "bg-rose-50 text-rose-700 border-rose-200"
                : ins.priority === "medium"
                ? darkMode
                  ? "bg-amber-950/40 text-amber-300 border-amber-500/30"
                  : "bg-amber-50 text-amber-700 border-amber-200"
                : darkMode
                ? "bg-slate-800 text-slate-400 border-slate-700"
                : "bg-slate-100 text-slate-600 border-slate-200";

            return (
              <div
                key={ins.id || i}
                className={`flex flex-col justify-between gap-3 rounded-xl border p-4 transition ${subtleBox}`}
              >
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${accent}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      {ins.priority && (
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${priorityBadge}`}
                        >
                          {ins.priority}
                        </span>
                      )}
                      {ins.metric && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            darkMode
                              ? "bg-teal-950/50 text-teal-300"
                              : "bg-teal-50 text-teal-700"
                          }`}
                        >
                          {ins.metric}
                        </span>
                      )}
                    </div>
                    <p className={`text-sm font-semibold leading-snug ${heading}`}>
                      {ins.title}
                    </p>
                    <p className={`mt-1 text-xs sm:text-sm leading-relaxed ${body}`}>
                      {ins.body}
                    </p>
                  </div>
                </div>

                {ins.actionPath && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => navigate(ins.actionPath)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#00b5ad] hover:underline underline-offset-2"
                    >
                      <span>{ins.actionLabel || "View details"}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}