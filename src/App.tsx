import { useEffect, useState } from "react";
import Dashboard from "@/components/Dashboard";
import type { Campaign, Conversation } from "@/lib/types";

interface BootstrapData {
  conversations: Conversation[];
  campaigns: Campaign[];
  mode: "simulated" | "live";
}

/**
 * React SPA entry component.
 * Loads the initial dashboard data from the Express REST API, then renders
 * the dashboard. All live updates flow through Socket.IO afterwards.
 */
export default function App() {
  const [data, setData] = useState<BootstrapData | null>(null);

  useEffect(() => {
    void Promise.all([
      fetch("/api/conversations").then((r) => r.json()),
      fetch("/api/campaigns").then((r) => r.json()),
      fetch("/api/settings").then((r) => r.json()),
    ])
      .then(([conversationsRes, campaignsRes, settingsRes]) => {
        setData({
          conversations: Array.isArray(conversationsRes.conversations)
            ? conversationsRes.conversations
            : [],
          campaigns: Array.isArray(campaignsRes.campaigns)
            ? campaignsRes.campaigns
            : [],
          mode: settingsRes?.simulated ? "simulated" : "live",
        });
      })
      .catch(() => {
        // API unreachable — render an empty dashboard so the UI still works.
        setData({ conversations: [], campaigns: [], mode: "simulated" });
      });
  }, []);

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Loading WhatsApp Campaign Hub…
      </div>
    );
  }

  return (
    <Dashboard
      initialConversations={data.conversations}
      initialCampaigns={data.campaigns}
      mode={data.mode}
    />
  );
}
