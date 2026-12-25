import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { notificationService } from "@/services";
import { openEventStream } from "@/lib/api";
import { Bell, BellRing, Trash2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { usePushNotifications } from "@/hooks/usePushNotifications";

const NotificationBell = () => {
  const { user, organization } = useAuth();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(new Set());
  const orgId = organization?.id ?? user?.organizationId;
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const { requestPermissionAndSubscribe, permission } = usePushNotifications();
  const wrapRef = useRef(null);

  // Close the dropdown on outside click or Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("touchstart", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        const data = await notificationService.list({ page, limit: 20 });
        if (mounted) {
          setError("");
          const last = data?.meta?.pagination?.pages || 1;
          setPages(last);
          if (page > last) setPage(last);
          setItems(data?.data || []);
          setUnread(data?.summary?.unreadCount || 0);
        }
      } catch { if (mounted) setError("Could not refresh notifications."); }
    };
    load();
    return () => { mounted = false; };
  }, [user?.id, orgId, page, refresh]);

  useEffect(() => {
    setItems([]);
    setUnread(0);
    setPage(1);
    setPages(1);
    setError("");
    const load = () => setRefresh(value => value + 1);
    const stream = openEventStream("/sse/stream", {
      onEvent: (evt, data) => {
        const sourceOrg = data?.payload?.orgId ?? data?.orgId;
        if (sourceOrg && sourceOrg !== orgId) return;
        if (evt === "notification.new" || evt === "notifications.read_all") load();
        if (["LEAD_CREATED", "LEAD_UPDATED", "DEAL_CREATED", "DEAL_UPDATED", "PAYMENT_SUCCEEDED", "PAYMENT_FAILED", "USER_INVITED", "USER_JOINED", "INTEGRATION_SYNCED"].includes(evt)) {
          load();
        }

        // Trigger in-app toast directly from SSE
        if (evt === "notification.new" && data) {
          const payload = data.payload || data;
          const message = payload.message || "You have a new notification";
          const category = payload.category || "";
          const title = (category ? category.charAt(0).toUpperCase() + category.slice(1) : "New") + " Notification";

          // OS native popup only (no in-app white toast)
          if ("Notification" in window && Notification.permission === "granted") {
            try {
              new Notification(title, { body: message });
            } catch (e) {
              console.error("Failed to show OS notification:", e);
            }
          }
        }
      },
    });
    const id = setInterval(load, 60_000);
    return () => { stream.close(); clearInterval(id); };
  }, [user?.id, orgId]);

  const perform = async (key, action) => {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    try {
      await action();
      setRefresh(value => value + 1);
    } catch {
      setError("Could not update notifications. Please try again.");
    } finally {
      pending.current.delete(key);
    }
  };

  const openItem = (item, follow = true) => perform(item.id, async () => {
    if (!item.is_read) await notificationService.markRead(item.id);
    if (follow && /^\/(?![\/\\])/.test(item.link || "")) {
      const target = new URL(item.link, window.location.origin);
      if (target.origin === window.location.origin) {
        setOpen(false);
        navigate(target.pathname + target.search + target.hash);
      }
    }
  });

  const markAll = () => perform("read", () => notificationService.markAllRead());
  const deleteAll = () => perform("clear", () => notificationService.removeAll());
  const deleteOne = id => perform(id, () => notificationService.remove(id));

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { if (!open) { setPage(1); setRefresh(v => v + 1); } setOpen(!open); }}
        className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-600 shadow-sm transition hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
        aria-label="Notifications"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[90vw] sm:w-96 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900">
          <div className="flex flex-col border-b border-gray-200 dark:border-gray-800">
            <div className="flex items-center justify-between px-4 py-3 text-sm font-semibold">
              <span>Notifications</span>
              <div className="flex items-center gap-3">
                <button type="button" onClick={markAll} className="text-xs font-normal text-teal-600 hover:underline">Mark all read</button>
                <button type="button" onClick={deleteAll} className="text-xs font-normal text-red-500 hover:underline">Clear all</button>
              </div>
            </div>
            {permission === "default" && (
              <div className="bg-teal-50 px-4 py-2 flex items-center justify-between dark:bg-teal-900/20">
                <span className="text-xs text-teal-800 dark:text-teal-200 flex items-center gap-1.5"><BellRing size={14} /> Enable push notifications</span>
                <button onClick={requestPermissionAndSubscribe} className="text-xs font-semibold text-teal-600 hover:underline dark:text-teal-400">Enable</button>
              </div>
            )}
          </div>
          {error && <p role="alert" className="px-4 py-2 text-sm text-red-500">{error}</p>}
          <ul key={page} className="max-h-80 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-800">
            {items.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-gray-500">No notifications yet.</li>
            ) : items.map((n) => (
              <li key={n.id} className={`group flex items-start gap-2 px-4 py-3 text-sm ${n.is_read ? "" : "bg-teal-50/50 dark:bg-teal-900/10"}`}>
                <div className="mt-0.5 h-2 w-2 shrink-0 rounded-full" style={{ background: n.is_read ? "transparent" : "#14b8a6" }} />
                <button type="button" onClick={() => openItem(n)}
                  className="min-w-0 flex-1 break-words text-left hover:underline focus-visible:outline-teal-500">
                  <p className="font-medium text-gray-900 dark:text-white">{n.message}</p>
                  <p className="text-xs text-gray-500">{n.type.replaceAll("_", " ")} · {new Date(n.createdAt).toLocaleString()}</p>
                </button>
                <div className="flex flex-col items-end gap-2">
                  {!n.is_read && (
                    <button type="button" onClick={() => openItem(n, false)} className="text-xs text-teal-600 hover:underline">Read</button>
                  )}
                  <button type="button" onClick={() => deleteOne(n.id)} className="text-gray-400 hover:text-red-500 transition-colors" title="Delete notification">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex justify-between border-t px-4 py-2 text-xs dark:border-gray-700 dark:text-white">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
              <span>Page {page} of {pages}</span>
              <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Older</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default NotificationBell;
