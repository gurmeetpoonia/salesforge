
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Mail,
  Search,
  RefreshCw,
  Inbox as InboxIcon,
  AlertCircle,
  Clock,
  User,
  Sparkles,
  MessageSquare,
  ArrowLeft,
} from "lucide-react";
import { emailTrackingService } from "@/services";
import {
  UptoPage,
  UptoHero,
  UptoSpinner,
  UptoError,
  UptoEmptyState,
} from "@/components/UI/UptoHooks";
import { toast } from "sonner";

const getMetadata = (event) =>
  event?.metadata && typeof event.metadata === "object"
    ? event.metadata
    : {};

const getIntentStyle = (intent) => {
  const styles = {
    INTERESTED: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
    MEETING_REQUEST: "bg-blue-500/10 text-blue-600 border-blue-500/20",
    QUESTION: "bg-amber-500/10 text-amber-600 border-amber-500/20",
    NOT_INTERESTED: "bg-rose-500/10 text-rose-600 border-rose-500/20",
    OUT_OF_OFFICE: "bg-slate-500/10 text-slate-600 border-slate-500/20",
  };

  return styles[intent] || "bg-slate-500/10 text-slate-600 border-slate-500/20";
};

const Inbox = () => {
  const [replies, setReplies] = useState([]);
  const [selectedReply, setSelectedReply] = useState(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const loadReplies = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    setError("");

    try {
      const result = await emailTrackingService.events({
        type: "REPLIED",
        page: 1,
        limit: 100,
      });

      const items = Array.isArray(result?.items) ? result.items : [];
      setReplies(items);

      setSelectedReply((current) => {
        if (!current) return null;
        return items.find((item) => item.id === current.id) || null;
      });
    } catch (err) {
      const message =
        err?.response?.data?.message ||
        err?.message ||
        "Unable to load inbox replies.";

      setError(message);
      if (isRefresh) toast.error(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadReplies();
  }, [loadReplies]);

  const filteredReplies = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return replies;

    return replies.filter((reply) => {
      const metadata = getMetadata(reply);
      const body = String(metadata.body || "").toLowerCase();

      return (
        String(reply.recipient || "").toLowerCase().includes(query) ||
        String(reply.subject || "").toLowerCase().includes(query) ||
        body.includes(query)
      );
    });
  }, [replies, search]);

  const formatDate = (date) => {
    if (!date) return "Date unavailable";

    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime())
      ? "Date unavailable"
      : parsed.toLocaleString();
  };

  if (loading) {
    return (
      <UptoPage>
        <div className="flex min-h-[50vh] items-center justify-center">
          <UptoSpinner />
        </div>
      </UptoPage>
    );
  }

  if (error && replies.length === 0) {
    return (
      <UptoPage>
        <UptoError
          title="Unable to load Inbox"
          message={error}
          action={
            <button
              onClick={() => loadReplies()}
              className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
            >
              Try again
            </button>
          }
        />
      </UptoPage>
    );
  }

  return (
    <UptoPage>
      <UptoHero
        title="Inbox"
        description="View and analyze replies received from your email campaigns."
        icon={Mail}
      />

      <div className="mt-6 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(300px,0.9fr)_minmax(0,1.4fr)]">
        <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900">
          <div className="border-b border-slate-200 p-4 dark:border-white/10">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Received Replies
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {filteredReplies.length} replies
                </p>
              </div>

              <button
                onClick={() => loadReplies(true)}
                disabled={refreshing}
                title="Refresh inbox"
                className="rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                <RefreshCw
                  size={17}
                  className={refreshing ? "animate-spin" : ""}
                />
              </button>
            </div>

            <div className="relative">
              <Search
                size={17}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search replies..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm text-slate-900 outline-none transition focus:border-blue-500 dark:border-white/10 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="max-h-[650px] overflow-y-auto">
            {filteredReplies.length === 0 ? (
              <div className="p-6 text-center">
                <InboxIcon
                  size={32}
                  className="mx-auto mb-3 text-slate-400"
                />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  {search ? "No matching replies" : "No replies yet"}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {search
                    ? "Try a different search term."
                    : "Incoming campaign replies will appear here."}
                </p>
              </div>
            ) : (
              filteredReplies.map((reply) => {
                const metadata = getMetadata(reply);
                const body = String(
                  metadata.body || "No message content available."
                );
                const active = selectedReply?.id === reply.id;

                return (
                  <button
                    key={reply.id}
                    onClick={() => setSelectedReply(reply)}
                    className={`block w-full border-b border-slate-100 p-4 text-left transition dark:border-white/5 ${
                      active
                        ? "bg-blue-50 dark:bg-blue-500/10"
                        : "hover:bg-slate-50 dark:hover:bg-white/5"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400">
                        <User size={18} />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {reply.recipient || "Unknown address"}
                          </p>
                          <span className="shrink-0 text-[10px] text-slate-500">
                            {reply.createdAt
                              ? new Date(reply.createdAt).toLocaleDateString()
                              : ""}
                          </span>
                        </div>

                        <p className="mt-1 truncate text-xs font-medium text-slate-700 dark:text-slate-300">
                          {reply.subject || "(No subject)"}
                        </p>

                        <p className="mt-1 line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                          {body}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900">
          {!selectedReply ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
              <div className="mb-4 rounded-2xl bg-blue-500/10 p-4 text-blue-600 dark:text-blue-400">
                <Mail size={30} />
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Select a reply
              </h2>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                Choose an email from the list to read its content and view its
                AI analysis.
              </p>
            </div>
          ) : (
            <ReplyDetails
              reply={selectedReply}
              formatDate={formatDate}
              onBack={() => setSelectedReply(null)}
            />
          )}
        </section>
      </div>
    </UptoPage>
  );
};

const ReplyDetails = ({ reply, formatDate, onBack }) => {
  const metadata = getMetadata(reply);
  const intelligence = metadata.replyIntelligence || {};
  const body = metadata.body || "No message content available.";

  return (
    <div>
      <div className="flex items-center gap-3 border-b border-slate-200 p-4 dark:border-white/10">
        <button
          onClick={onBack}
          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 xl:hidden"
          title="Back to replies"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-bold text-slate-900 dark:text-white">
            {reply.subject || "(No subject)"}
          </h2>
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
            Reply address: {reply.recipient || "Unknown"}
          </p>
        </div>
      </div>

      <div className="max-h-[650px] space-y-5 overflow-y-auto p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Clock size={14} />
          <span>{formatDate(reply.createdAt)}</span>
        </div>

        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <MessageSquare size={16} />
            Message
          </h3>
          <div className="whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-700 dark:border-white/10 dark:bg-slate-800 dark:text-slate-200">
            {body}
          </div>
        </div>

        <div>
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Sparkles size={16} className="text-violet-500" />
            AI Reply Analysis
          </h3>

          {intelligence.intent ||
          intelligence.summary ||
          intelligence.suggestedAction ? (
            <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/50 p-4 dark:border-violet-500/20 dark:bg-violet-500/5">
              {intelligence.intent && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Intent
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${getIntentStyle(
                      intelligence.intent
                    )}`}
                  >
                    {intelligence.intent.replaceAll("_", " ")}
                  </span>
                </div>
              )}

              {intelligence.sentiment && (
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  <strong>Sentiment:</strong> {intelligence.sentiment}
                </p>
              )}

              {intelligence.summary && (
                <p className="text-sm leading-6 text-slate-700 dark:text-slate-300">
                  <strong>Summary:</strong> {intelligence.summary}
                </p>
              )}

              {intelligence.rejectionReason && (
                <p className="text-sm text-rose-600 dark:text-rose-400">
                  <strong>Rejection reason:</strong>{" "}
                  {intelligence.rejectionReason}
                </p>
              )}

              {intelligence.suggestedAction && (
                <p className="text-sm leading-6 text-slate-700 dark:text-slate-300">
                  <strong>Suggested action:</strong>{" "}
                  {intelligence.suggestedAction}
                </p>
              )}

              {intelligence.suggestedReply && (
                <div className="rounded-lg border border-violet-200 bg-white p-3 dark:border-violet-500/20 dark:bg-slate-900">
                  <p className="mb-1 text-xs font-bold text-violet-600 dark:text-violet-400">
                    Suggested reply
                  </p>
                  <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700 dark:text-slate-300">
                    {intelligence.suggestedReply}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
              <AlertCircle size={17} className="mb-2" />
              AI analysis is not available for this reply.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Inbox;
