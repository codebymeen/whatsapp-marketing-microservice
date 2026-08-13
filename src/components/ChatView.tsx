import { useCallback, useEffect, useRef, useState } from "react";
import { formatPhone, formatTime, initialsOf, timeAgo } from "@/lib/format";
import { onLogUpdate, onMessageNew } from "@/lib/live";
import type { Conversation, ThreadItem } from "@/lib/types";

interface ChatViewProps {
  conversations: Conversation[];
  activePhone: string | null;
  connState: "connecting" | "connected" | "polling";
  mode: "simulated" | "live";
  onSelect: (phone: string) => void;
  onMarkRead: (phone: string) => void;
}

function logToThreadItem(
  log: import("@/lib/types").MessageLog,
): ThreadItem | null {
  if (!log.sentAt) return null;
  return {
    id: `out-${log.id}`,
    direction: "out",
    body:
      log.kind === "text"
        ? log.body ?? ""
        : log.body
          ? `📩 ${log.templateName}: ${log.body}`
          : `📩 ${log.templateName}`,
    type: log.kind,
    status: log.status,
    timestamp: log.sentAt,
  };
}

function StatusTicks({ status }: { status: string }) {
  if (status === "failed") {
    return (
      <span className="text-[10px] font-semibold text-red-300">failed ⚠</span>
    );
  }
  if (status === "simulated") {
    return <span className="text-[10px] font-medium text-emerald-100/90">demo ✓</span>;
  }
  if (status === "queued") {
    return <span className="text-[10px] font-medium text-emerald-100/70">queued</span>;
  }
  const color = status === "read" ? "text-sky-300" : "text-emerald-100/90";
  return (
    <span className={`inline-flex items-center gap-0.5 ${color}`}>
      {status === "delivered" || status === "read" ? (
        <>
          <svg width="14" height="9" viewBox="0 0 16 10" fill="none">
            <path d="M1 5.2L4.4 8.6L10.6 1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M5.6 5.2L9 8.6L15.2 1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />
          </svg>
        </>
      ) : (
        <svg width="11" height="9" viewBox="0 0 12 10" fill="none">
          <path d="M1 5.2L4.4 8.6L10.6 1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

export default function ChatView({
  conversations,
  activePhone,
  connState,
  mode,
  onSelect,
  onMarkRead,
}: ChatViewProps) {
  const [thread, setThread] = useState<ThreadItem[] | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activePhone;

  const loadThread = useCallback(
    async (phone: string) => {
      setThreadLoading(true);
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(phone)}/messages`,
          { cache: "no-store" },
        );
        const data = await res.json();
        setThread(data.messages ?? []);
        void fetch(`/api/conversations/${encodeURIComponent(phone)}/read`, {
          method: "POST",
        }).catch(() => {});
        onMarkRead(phone);
      } catch {
        setThread([]);
      } finally {
        setThreadLoading(false);
      }
    },
    [onMarkRead],
  );

  useEffect(() => {
    if (activePhone) void loadThread(activePhone);
    else setThread(null);
  }, [activePhone, loadThread]);

  /* Live updates via Socket.IO (or polling refresh triggered by connState). */
  useEffect(() => {
    const offNew = onMessageNew(({ message }) => {
      if (!activeRef.current || message.from !== activeRef.current) return;
      setThread((prev) => {
        const item: ThreadItem = {
          id: `in-${message.id}`,
          direction: "in",
          body: message.body ?? `[${message.type}]`,
          type: message.type,
          status: "received",
          timestamp: message.timestamp,
        };
        if (!prev) return [item];
        if (prev.some((t) => t.id === item.id)) return prev;
        return [...prev, item];
      });
      void fetch(
        `/api/conversations/${encodeURIComponent(message.from)}/read`,
        { method: "POST" },
      ).catch(() => {});
      onMarkRead(message.from);
    });

    const offLog = onLogUpdate(({ log }) => {
      if (!activeRef.current || log.to !== activeRef.current) return;
      const item = logToThreadItem(log);
      if (!item) return;
      setThread((prev) => {
        if (!prev) return [item];
        const idx = prev.findIndex((t) => t.id === item.id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = item;
          return next;
        }
        return [...prev, item];
      });
    });

    return () => {
      offNew();
      offLog();
    };
  }, [onMarkRead]);

  /* Polling fallback when Socket.IO is unavailable. */
  useEffect(() => {
    if (connState === "connected" || !activePhone) return;
    const interval = setInterval(() => {
      if (activeRef.current) void loadThread(activeRef.current);
    }, 3000);
    return () => clearInterval(interval);
  }, [connState, activePhone, loadThread]);

  /* Auto-scroll to the newest message. */
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread?.length, activePhone]);

  const sendReply = async () => {
    const text = draft.trim();
    if (!text || !activePhone || sending) return;
    setSending(true);
    setDraft("");
    try {
      const res = await fetch("/api/messages/send-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: activePhone, text }),
      });
      const data = await res.json();
      if (data.success && data.log) {
        const item = logToThreadItem(data.log);
        if (item) {
          setThread((prev) => {
            const list = prev ?? [];
            const idx = list.findIndex((t) => t.id === item.id);
            if (idx >= 0) {
              const next = [...list];
              next[idx] = item;
              return next;
            }
            return [...list, item];
          });
        }
      }
    } catch {
      /* ignore */
    } finally {
      setSending(false);
    }
  };

  const activeConversation = conversations.find(
    (c) => c.phone === activePhone,
  );

  return (
    <div className="grid min-h-[620px] grid-cols-1 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-xl shadow-black/40 md:grid-cols-[340px_1fr]">
      {/* Conversation list */}
      <aside className="flex flex-col border-b border-zinc-800 md:border-b-0 md:border-r">
        <div className="border-b border-zinc-800 px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-200">Live Chat</h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            {connState === "connected"
              ? "Real-time via Socket.IO"
              : connState === "polling"
                ? "Polling fallback (socket unavailable)"
                : "Connecting…"}
          </p>
        </div>
        <div className="max-h-[540px] flex-1 overflow-y-auto">
          {conversations.length === 0 && (
            <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" className="text-zinc-700">
                <path d="M21 11.5C21 16.194 16.97 20 12 20C10.8 20 9.66 19.78 8.62 19.38L3 21L4.72 15.83C4.24 14.55 4 13.14 4 11.5C4 6.806 8.03 3 13 3C16.97 3 21 6.806 21 11.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <p className="text-sm text-zinc-400">No conversations yet</p>
              <p className="text-xs text-zinc-600">
                Send a campaign or push a webhook message to see replies here.
              </p>
            </div>
          )}
          {conversations.map((c) => (
            <button
              key={c.phone}
              onClick={() => onSelect(c.phone)}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                c.phone === activePhone
                  ? "bg-emerald-500/10 border-l-2 border-emerald-500"
                  : "hover:bg-zinc-900 border-l-2 border-transparent"
              }`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-sm font-semibold text-emerald-300">
                {initialsOf(c.name, c.phone)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-zinc-200">
                    {c.name ?? formatPhone(c.phone)}
                  </span>
                  <span className="shrink-0 text-[11px] text-zinc-500">
                    {timeAgo(c.lastMessageAt)}
                  </span>
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-zinc-500">
                    {c.lastBody ?? "No messages yet"}
                  </span>
                  {c.unread > 0 && (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-emerald-950">
                      {c.unread}
                    </span>
                  )}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Thread */}
      <section className="flex min-h-[620px] flex-col bg-zinc-950">
        {!activeConversation ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-zinc-900">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" className="text-emerald-500">
                <path d="M21 11.5C21 16.194 16.97 20 12 20C10.8 20 9.66 19.78 8.62 19.38L3 21L4.72 15.83C4.24 14.55 4 13.14 4 11.5C4 6.806 8.03 3 13 3C16.97 3 21 6.806 21 11.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
            </span>
            <p className="text-sm font-medium text-zinc-300">
              Select a conversation
            </p>
            <p className="max-w-sm text-xs text-zinc-500">
              Incoming webhook messages from Meta appear here instantly over
              WebSockets — no page refresh needed.
            </p>
          </div>
        ) : (
          <>
            <header className="flex items-center gap-3 border-b border-zinc-800 px-4 py-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-zinc-800 text-sm font-semibold text-emerald-300">
                {initialsOf(activeConversation.name, activeConversation.phone)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-zinc-100">
                  {activeConversation.name ?? formatPhone(activeConversation.phone)}
                </p>
                <p className="text-xs text-zinc-500">
                  {formatPhone(activeConversation.phone)}
                </p>
              </div>
              {mode === "simulated" && (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-400">
                  Demo mode
                </span>
              )}
            </header>

            <div
              ref={scrollRef}
              className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
            >
              {threadLoading && (
                <p className="text-center text-xs text-zinc-600">Loading…</p>
              )}
              {!threadLoading && thread?.length === 0 && (
                <p className="text-center text-xs text-zinc-600">
                  No messages yet.
                </p>
              )}
              {thread?.map((item) => (
                <div
                  key={item.id}
                  className={`flex ${
                    item.direction === "in" ? "justify-start" : "justify-end"
                  }`}
                >
                  <div
                    className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow ${
                      item.direction === "in"
                        ? "rounded-tl-sm bg-zinc-800 text-zinc-100"
                        : "rounded-tr-sm bg-emerald-600 text-white"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{item.body}</p>
                    <p
                      className={`mt-1 flex items-center gap-1.5 text-[10px] ${
                        item.direction === "in"
                          ? "text-zinc-500"
                          : "text-emerald-100/80"
                      }`}
                    >
                      {formatTime(item.timestamp)}
                      {item.direction === "out" && (
                        <StatusTicks status={item.status} />
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <footer className="border-t border-zinc-800 p-3">
              <div className="flex items-center gap-2">
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void sendReply();
                  }}
                  placeholder="Reply to this customer…"
                  className="flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none transition-colors focus:border-emerald-500"
                />
                <button
                  onClick={() => void sendReply()}
                  disabled={!draft.trim() || sending}
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500 text-emerald-950 transition-opacity hover:bg-emerald-400 disabled:opacity-40"
                  title="Send reply"
                >
                  {sending ? (
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-900 border-t-transparent" />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" />
                    </svg>
                  )}
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
