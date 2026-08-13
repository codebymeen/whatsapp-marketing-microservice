import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDate, timeAgo } from "@/lib/format";
import { onCampaignUpdate, onLogUpdate } from "@/lib/live";
import type { Campaign, MessageLog } from "@/lib/types";

interface CampaignPanelProps {
  initialCampaigns: Campaign[];
  mode: "simulated" | "live";
  connState: "connecting" | "connected" | "polling";
}

const STATUS_STYLES: Record<string, string> = {
  queued: "bg-zinc-700/40 text-zinc-300",
  sending: "bg-sky-500/15 text-sky-400",
  completed: "bg-emerald-500/15 text-emerald-400",
  failed: "bg-red-500/15 text-red-400",
  sent: "bg-emerald-500/15 text-emerald-400",
  simulated: "bg-amber-500/15 text-amber-400",
  delivered: "bg-sky-500/15 text-sky-400",
  read: "bg-sky-500/15 text-sky-400",
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        STATUS_STYLES[status] ?? STATUS_STYLES.queued
      }`}
    >
      {status === "simulated" ? "demo" : status}
    </span>
  );
}

export default function CampaignPanel({
  initialCampaigns,
  mode,
  connState,
}: CampaignPanelProps) {
  const [campaigns, setCampaigns] = useState<Campaign[]>(initialCampaigns);
  const [name, setName] = useState("");
  const [templateName, setTemplateName] = useState("hello_world");
  const [bodyText, setBodyText] = useState("");
  const [language, setLanguage] = useState("en_US");
  const [phoneText, setPhoneText] = useState("");
  const [demoReplies, setDemoReplies] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [logsByCampaign, setLogsByCampaign] = useState<Record<number, MessageLog[]>>({});
  const [logsLoading, setLogsLoading] = useState(false);

  const parsedNumbers = useMemo(() => {
    const list = phoneText
      .split(/[\n,;]+/)
      .map((s) => s.trim().replace(/[^\d]/g, ""))
      .filter((s) => s.length >= 6);
    return [...new Set(list)];
  }, [phoneText]);

  const refreshCampaigns = useCallback(async () => {
    try {
      const res = await fetch("/api/campaigns", { cache: "no-store" });
      const data = await res.json();
      if (Array.isArray(data.campaigns)) setCampaigns(data.campaigns);
    } catch {
      /* ignore */
    }
  }, []);

  const loadLogs = useCallback(async (id: number) => {
    setLogsLoading(true);
    try {
      const res = await fetch(`/api/campaigns/${id}/logs`, {
        cache: "no-store",
      });
      const data = await res.json();
      setLogsByCampaign((prev) => ({ ...prev, [id]: data.logs ?? [] }));
    } catch {
      /* ignore */
    } finally {
      setLogsLoading(false);
    }
  }, []);

  /* Live campaign progress via Socket.IO events. */
  useEffect(() => {
    const offCampaign = onCampaignUpdate(({ campaign }) => {
      setCampaigns((prev) => {
        const idx = prev.findIndex((c) => c.id === campaign.id);
        if (idx === -1) return [campaign, ...prev];
        const next = [...prev];
        next[idx] = campaign;
        return next;
      });
    });
    const offLog = onLogUpdate(({ log }) => {
      const campaignId = log.campaignId;
      if (!campaignId) return;
      setLogsByCampaign((prev) => {
        const list = prev[campaignId] ?? [];
        const idx = list.findIndex((l) => l.id === log.id);
        if (idx === -1) {
          return { ...prev, [campaignId]: [...list, log] };
        }
        const next = [...list];
        next[idx] = log;
        return { ...prev, [campaignId]: next };
      });
    });
    return () => {
      offCampaign();
      offLog();
    };
  }, []);

  /* Polling fallback when the socket is down. */
  useEffect(() => {
    if (connState === "connected") return;
    const interval = setInterval(() => {
      void refreshCampaigns();
      if (expandedId) void loadLogs(expandedId);
    }, 3000);
    return () => clearInterval(interval);
  }, [connState, refreshCampaigns, loadLogs, expandedId]);

  const toggleExpand = (id: number) => {
    const next = expandedId === id ? null : id;
    setExpandedId(next);
    if (next !== null && !logsByCampaign[next]) void loadLogs(next);
  };

  const submit = async () => {
    if (submitting) return;
    if (!templateName.trim()) {
      setNotice({ kind: "err", text: "Template name is required." });
      return;
    }
    if (parsedNumbers.length === 0) {
      setNotice({ kind: "err", text: "Enter at least one valid phone number." });
      return;
    }
    if (parsedNumbers.length > 50) {
      setNotice({
        kind: "err",
        text: `Maximum 50 phone numbers per request (you have ${parsedNumbers.length}).`,
      });
      return;
    }

    setSubmitting(true);
    setNotice(null);
    try {
      const res = await fetch("/campaign/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phoneNumbers: parsedNumbers,
          templateName: templateName.trim(),
          language,
          bodyText: bodyText.trim() || null,
          name: name.trim() || undefined,
          demoReplies,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? "Request failed." });
      } else {
        setNotice({
          kind: "ok",
          text: `Campaign queued: ${data.total} messages${data.simulated ? " (simulation mode)" : ""} · rate limit ${data.rateLimitMs}ms between sends.`,
        });
        await refreshCampaigns();
      }
    } catch {
      setNotice({ kind: "err", text: "Network error — could not reach the API." });
    } finally {
      setSubmitting(false);
    }
  };

  const running = campaigns.filter(
    (c) => c.status === "queued" || c.status === "sending",
  );

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[420px_1fr]">
      {/* --- Send form --- */}
      <div className="space-y-5 rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-xl shadow-black/40">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">Send Campaign</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Bulk WhatsApp template broadcast — up to{" "}
            <span className="font-semibold text-emerald-400">50 numbers</span>{" "}
            per request. Sends are throttled to ~1 msg/sec with automatic
            retry &amp; backoff on 429.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              Campaign name <span className="text-zinc-600">(optional)</span>
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Spring promo — wave 1"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                Template name <span className="text-red-400">*</span>
              </label>
              <input
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder="hello_world"
                className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2.5 text-sm text-zinc-100 outline-none focus:border-emerald-500"
              >
                <option value="en_US">en_US</option>
                <option value="en_GB">en_GB</option>
                <option value="es_ES">es_ES</option>
                <option value="es_MX">es_MX</option>
                <option value="pt_BR">pt_BR</option>
                <option value="fr_FR">fr_FR</option>
                <option value="de_DE">de_DE</option>
                <option value="ar_SA">ar_SA</option>
                <option value="hi_IN">hi_IN</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              Template body variable <span className="text-zinc-600">(optional)</span>
            </label>
            <input
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="Text for the template's {{1}} variable"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-400">
                Phone numbers <span className="text-red-400">*</span>
              </label>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  parsedNumbers.length > 50
                    ? "bg-red-500/15 text-red-400"
                    : parsedNumbers.length > 0
                      ? "bg-emerald-500/15 text-emerald-400"
                      : "bg-zinc-800 text-zinc-500"
                }`}
              >
                {parsedNumbers.length}/50
              </span>
            </div>
            <textarea
              value={phoneText}
              onChange={(e) => setPhoneText(e.target.value)}
              rows={5}
              placeholder={"15551234567\n15559876543\n44 7911 123456"}
              className="w-full resize-y rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
            <p className="mt-1 text-[11px] text-zinc-600">
              One number per line (commas also work). International format with
              country code.
            </p>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3">
            <input
              type="checkbox"
              checked={demoReplies}
              onChange={(e) => setDemoReplies(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-emerald-500"
            />
            <span className="text-xs text-zinc-400">
              <span className="font-medium text-zinc-300">
                Simulate customer replies
              </span>
              <span className="block text-zinc-600">
                Demo only: after each send, a fake customer reply arrives via
                the same webhook pipeline and pops up in Live Chat.
              </span>
            </span>
          </label>

          {notice && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                notice.kind === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-red-500/30 bg-red-500/10 text-red-300"
              }`}
            >
              {notice.text}
            </div>
          )}

          <button
            onClick={() => void submit()}
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-900 border-t-transparent" />
                Sending…
              </>
            ) : (
              <>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.993.993 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z" />
                </svg>
                Send Campaign
              </>
            )}
          </button>

          {mode === "simulated" && (
            <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-400/90">
              <span className="font-semibold">Simulation mode:</span> no
              WhatsApp token configured. Messages are logged as &ldquo;demo&rdquo;
              without calling Meta — configure real credentials in{" "}
              <span className="font-semibold">Settings</span> to go live.
            </p>
          )}
        </div>
      </div>

      {/* --- Campaign history --- */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-xl shadow-black/40">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">
            Campaign History
          </h2>
          {running.length > 0 && (
            <span className="flex items-center gap-1.5 rounded-full bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
              {running.length} running
            </span>
          )}
        </div>

        {campaigns.length === 0 ? (
          <p className="py-10 text-center text-sm text-zinc-600">
            No campaigns yet — send your first one from the form.
          </p>
        ) : (
          <ul className="space-y-3">
            {campaigns.map((c) => {
              const progress =
                c.total > 0 ? ((c.sent + c.failed) / c.total) * 100 : 0;
              const isRunning = c.status === "queued" || c.status === "sending";
              return (
                <li
                  key={c.id}
                  className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40"
                >
                  <button
                    onClick={() => toggleExpand(c.id)}
                    className="w-full px-4 py-3 text-left transition-colors hover:bg-zinc-900"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-zinc-200">
                          {c.name}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-500">
                          {c.templateName} · {c.language} ·{" "}
                          {timeAgo(c.createdAt)} · {c.mode}
                        </p>
                      </div>
                      <StatusBadge status={c.status} />
                    </div>
                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            isRunning ? "bg-sky-500" : "bg-emerald-500"
                          }`}
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-[11px] text-zinc-500">
                        {c.sent} sent · {c.failed} failed · {c.total} total
                      </span>
                    </div>
                  </button>
                  {expandedId === c.id && (
                    <div className="border-t border-zinc-800 px-4 py-3">
                      {logsLoading ? (
                        <p className="text-xs text-zinc-600">Loading log…</p>
                      ) : (
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-[10px] uppercase tracking-wide text-zinc-600">
                              <th className="pb-2 font-medium">Phone</th>
                              <th className="pb-2 font-medium">Status</th>
                              <th className="pb-2 font-medium">Meta message id</th>
                              <th className="pb-2 font-medium">Sent at</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(logsByCampaign[c.id] ?? []).map((log) => (
                              <tr key={log.id} className="border-t border-zinc-800/60">
                                <td className="py-2 font-mono text-zinc-300">
                                  {log.to}
                                </td>
                                <td className="py-2">
                                  <StatusBadge status={log.status} />
                                </td>
                                <td className="max-w-[120px] truncate py-2 font-mono text-zinc-600">
                                  {log.metaMessageId ?? "—"}
                                </td>
                                <td className="py-2 text-zinc-500">
                                  {formatDate(log.sentAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {!logsLoading &&
                        (logsByCampaign[c.id] ?? []).length === 0 && (
                          <p className="py-2 text-xs text-zinc-600">
                            No message logs yet.
                          </p>
                        )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
