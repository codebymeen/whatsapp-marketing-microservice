import { useEffect, useRef, useState } from "react";
import CampaignPanel from "./CampaignPanel";
import ChatView from "./ChatView";
import SettingsPanel from "./SettingsPanel";
import { bootstrapSocketServer, getSocket } from "@/lib/socket-client";
import {
  dispatchCampaignUpdate,
  dispatchLogUpdate,
  dispatchMessageNew,
  onMessageNew,
} from "@/lib/live";
import type { Campaign, Conversation } from "@/lib/types";

type ConnState = "connecting" | "connected" | "polling";

interface DashboardProps {
  initialConversations: Conversation[];
  initialCampaigns: Campaign[];
  mode: "simulated" | "live";
}

export default function Dashboard({
  initialConversations,
  initialCampaigns,
  mode,
}: DashboardProps) {
  const [tab, setTab] = useState<"chat" | "campaigns">("chat");
  const [connState, setConnState] = useState<ConnState>("connecting");
  const [conversations, setConversations] = useState<Conversation[]>(
    initialConversations,
  );
  const [activePhone, setActivePhone] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const connectedRef = useRef(false);

  const totalUnread = conversations.reduce((sum, c) => sum + c.unread, 0);

  /* Wire up Socket.IO once + REST polling fallback. */
  useEffect(() => {
    let cancelled = false;

    void bootstrapSocketServer().then(() => {
      if (cancelled) return;
      let socket;
      try {
        socket = getSocket();
      } catch {
        return;
      }

      const onConnect = () => {
        connectedRef.current = true;
        setConnState("connected");
      };
      const onDisconnect = () => {
        connectedRef.current = false;
        setConnState((prev) => (prev === "connected" ? "polling" : prev));
      };

      socket.on("connect", onConnect);
      socket.on("disconnect", onDisconnect);
      socket.on("message:new", dispatchMessageNew);
      socket.on("campaign:update", dispatchCampaignUpdate);
      socket.on("log:update", dispatchLogUpdate);
      if (socket.connected) onConnect();
    });

    const timer = setTimeout(() => {
      if (!cancelled && !connectedRef.current) setConnState("polling");
    }, 5000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  /* Conversation list updates (socket + REST fallback). */
  useEffect(() => {
    const off = onMessageNew(({ conversation }) => {
      setConversations((prev) => {
        const next = prev.filter((c) => c.phone !== conversation.phone);
        return [conversation, ...next];
      });
    });
    return () => off();
  }, []);

  useEffect(() => {
    if (connState === "connected") return;
    const interval = setInterval(() => {
      void fetch("/api/conversations", { cache: "no-store" })
        .then((r) => r.json())
        .then((data) => {
          if (Array.isArray(data.conversations)) {
            setConversations(data.conversations);
          }
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(interval);
  }, [connState]);

  const markRead = (phone: string) => {
    setConversations((prev) =>
      prev.map((c) => (c.phone === phone ? { ...c, unread: 0 } : c)),
    );
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-emerald-950">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path d="M21 11.5C21 16.194 16.97 20 12 20C10.8 20 9.66 19.78 8.62 19.38L3 21L4.72 15.83C4.24 14.55 4 13.14 4 11.5C4 6.806 8.03 3 13 3C16.97 3 21 6.806 21 11.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              </svg>
            </span>
            <div>
              <h1 className="text-sm font-bold leading-tight tracking-tight">
                WhatsApp Campaign Hub
              </h1>
              <p className="text-[11px] leading-tight text-zinc-500">
                Meta Cloud API · Bulk sender · Live webhooks
              </p>
            </div>
          </div>

          <nav className="ml-4 flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900/60 p-1">
            <button
              onClick={() => setTab("chat")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === "chat"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Live Chat
              {totalUnread > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-emerald-950">
                  {totalUnread}
                </span>
              )}
            </button>
            <button
              onClick={() => setTab("campaigns")}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === "campaigns"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Campaigns
            </button>
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:flex ${
                mode === "simulated"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  mode === "simulated" ? "bg-amber-400" : "bg-emerald-400"
                }`}
              />
              {mode === "simulated" ? "Simulation" : "Live"}
            </span>
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:flex ${
                connState === "connected"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : connState === "polling"
                    ? "border-zinc-700 bg-zinc-800/60 text-zinc-400"
                    : "border-zinc-700 bg-zinc-800/60 text-zinc-500"
              }`}
              title="WebSocket connection status"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  connState === "connected"
                    ? "animate-pulse bg-emerald-400"
                    : connState === "polling"
                      ? "bg-zinc-500"
                      : "bg-zinc-600"
                }`}
              />
              {connState === "connected"
                ? "Socket.IO"
                : connState === "polling"
                  ? "Polling"
                  : "Connecting"}
            </span>
            <button
              onClick={() => setSettingsOpen(true)}
              className="rounded-xl border border-zinc-800 bg-zinc-900 p-2.5 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
              title="API settings"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {mode === "simulated" && (
          <div className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-gradient-to-r from-amber-500/10 to-transparent px-4 py-3">
            <span className="mt-0.5 text-amber-400">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0zM12 9v4M12 17h.01" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <p className="text-xs leading-relaxed text-amber-300/90">
              <span className="font-semibold">Demo mode —</span> no WhatsApp
              Cloud API token is configured, so campaigns are simulated and
              customers auto-reply through the real webhook pipeline. Add your
              token &amp; phone number ID in{" "}
              <button
                onClick={() => setSettingsOpen(true)}
                className="font-semibold underline underline-offset-2 hover:text-amber-200"
              >
                Settings
              </button>{" "}
              to go live with the Meta Graph API.
            </p>
          </div>
        )}

        {tab === "chat" ? (
          <ChatView
            conversations={conversations}
            activePhone={activePhone}
            connState={connState}
            mode={mode}
            onSelect={setActivePhone}
            onMarkRead={markRead}
          />
        ) : (
          <CampaignPanel
            initialCampaigns={initialCampaigns}
            mode={mode}
            connState={connState}
          />
        )}
      </main>

      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
