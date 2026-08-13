import { useEffect, useState } from "react";

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
}

interface SettingsStatus {
  hasToken: boolean;
  hasPhoneNumberId: boolean;
  hasAppSecret: boolean;
  verifyToken: string;
  apiVersion: string;
  simulated: boolean;
  tokenSource: "env" | "database";
}

export default function SettingsPanel({ open, onClose }: SettingsPanelProps) {
  const [status, setStatus] = useState<SettingsStatus | null>(null);
  const [token, setToken] = useState("");
  const [phoneNumberId, setPhoneNumberId] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSaved(false);
    setError(null);
    void fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((s: SettingsStatus) => {
        setStatus(s);
        setVerifyToken(s.verifyToken ?? "");
      })
      .catch(() => setError("Could not load settings."));
  }, [open]);

  if (!open) return null;

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      // Empty secret fields mean "keep the current value". Only include a
      // secret when the user typed a replacement; the verify token is always
      // sent because its current value is loaded into the form.
      const values: Record<string, string> = {
        whatsapp_verify_token: verifyToken,
      };
      if (token.trim()) values.whatsapp_token = token.trim();
      if (phoneNumberId.trim()) {
        values.whatsapp_phone_number_id = phoneNumberId.trim();
      }
      if (appSecret.trim()) values.whatsapp_app_secret = appSecret.trim();

      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await res.json();
      if (res.ok) {
        setStatus((prev) => (prev ? { ...prev, ...data } : prev));
        setSaved(true);
        setToken("");
        setPhoneNumberId("");
        setAppSecret("");
      } else {
        setError(data.error ?? "Failed to save.");
      }
    } catch {
      setError("Network error.");
    } finally {
      setSaving(false);
    }
  };

  const flag = (on: boolean, label: string) => (
    <span
      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
        on ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-800 text-zinc-500"
      }`}
    >
      {on ? `✓ ${label}` : `✗ ${label}`}
    </span>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-zinc-700 bg-zinc-950 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              WhatsApp Cloud API Settings
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Credentials are stored in the database (env vars take precedence).
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-300"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {status && (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
            {flag(status.hasToken, "Access token")}
            {flag(status.hasPhoneNumberId, "Phone number ID")}
            {flag(status.hasAppSecret, "App secret")}
            <span
              className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                status.simulated
                  ? "bg-amber-500/15 text-amber-400"
                  : "bg-emerald-500/15 text-emerald-400"
              }`}
            >
              {status.simulated ? "Simulation mode" : "Live mode"}
            </span>
            <span className="w-full text-[10px] text-zinc-600">
              API version {status.apiVersion} · source: {status.tokenSource}
            </span>
          </div>
        )}

        <div className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              WhatsApp access token
            </label>
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={status?.hasToken ? "•••••••• (leave empty to keep)" : "EAAG…"}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              Phone number ID
            </label>
            <input
              type="password"
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
              placeholder={status?.hasPhoneNumberId ? "•••••••• (leave empty to keep)" : "123456789012345"}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              Webhook verify token
            </label>
            <input
              value={verifyToken}
              onChange={(e) => setVerifyToken(e.target.value)}
              placeholder="any-random-string-you-choose"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
            <p className="mt-1 text-[11px] text-zinc-600">
              Used in Meta&apos;s{" "}
              <code className="text-zinc-500">GET /webhook/whatsapp?hub.mode=subscribe&amp;hub.verify_token=…</code>{" "}
              handshake.
            </p>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              App secret{" "}
              <span className="text-zinc-600">
                (required for secure live webhooks)
              </span>
            </label>
            <input
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder={status?.hasAppSecret ? "•••••••• (leave empty to keep)" : "Meta app secret"}
              className="w-full rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
            />
          </div>
        </div>

        {error && (
          <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </p>
        )}
        {saved && (
          <p className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
            Settings saved. Reload the page if you want the mode badge to
            refresh immediately.
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-xl border border-zinc-700 px-4 py-2.5 text-sm text-zinc-300 transition-colors hover:bg-zinc-800"
          >
            Close
          </button>
          <button
            onClick={() => void save()}
            disabled={saving}
            className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-emerald-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
          >
            {saving && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-emerald-900 border-t-transparent" />
            )}
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
