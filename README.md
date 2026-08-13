# WhatsApp Marketing & Webhooks — Full-Stack Microservice

> 📹 **[▶️ Watch the video walkthrough](https://www.loom.com/share/YOUR_VIDEO_LINK_HERE)**
> *← Replace this link with your Loom/Zoom recording demonstrating the architecture, MySQL schema and a live demo (replace this line before submitting).*

A full-stack microservice that manages **WhatsApp Business Cloud API** interactions:

- 📨 **Bulk sender** — `POST /campaign/send` accepts up to **50 phone numbers + a template message** and sends them with rate limiting (fixed inter-message delay + retry/backoff on `429`), so Meta's API is never overwhelmed.
- 🔔 **Webhook endpoint** — `GET`/`POST /webhook/whatsapp` receives incoming customer messages and delivery statuses (sent / delivered / read) from Meta, with verify-token handshake and optional `X-Hub-Signature-256` HMAC validation.
- 🔌 **Socket.IO** — every webhook message is persisted and instantly emitted to the browser over WebSockets.
- 💬 **Live Chat View** — replies from customers appear in the chat screen in real time, no refresh needed.
- 📊 **Campaign Dashboard** — a "Send Campaign" UI with live progress bars, delivery logs and an unread badge.
- 🗄️ **MySQL** — contact list, sent-message logs and incoming webhook messages are all stored in MySQL (Drizzle ORM).

> **Note on this sandbox:** the hosted preview runs on PostgreSQL because that is what the preview environment provides. The schema is 100% MySQL-compatible — see [Using MySQL](#using-mysql) for the one-minute switch. Everything else (webhooks, bulk sender, sockets, UI) is identical.

---

## 🧱 Architecture

```
                    ┌────────────────────────── Meta WhatsApp Cloud API
                    │  (Graph API v21.0 + webhooks)
                    │
   POST /campaign/send ──▶ campaign runner ──▶ POST graph.facebook.com/.../messages
   (max 50 numbers)        rate limited (~1/s)      │
                    │        retry + backoff        │
                    ▼                               ▼
   GET/POST /webhook/whatsapp ◀─────────────── incoming messages + statuses
        │ (verify token / HMAC)
        ▼
   MySQL (contacts, campaigns, message_logs, incoming_messages, app_settings)
        │
        ▼
   Socket.IO emit ── "message:new" ──▶ Browser dashboard (live chat + progress)
```

**Stack:** plain **React 19 + Vite** SPA frontend and a standalone **Node.js + Express** backend, exactly as the assignment asks for ("Backend: Node.js/Express, Frontend: React.js"). Drizzle ORM persists to MySQL (auto-detected from `DATABASE_URL`), and a Socket.IO server is attached to the same Express HTTP server.

### Key files

| Path | Purpose |
| --- | --- |
| `server.ts` | **Express backend** — webhook, campaign sender, REST API, Socket.IO, static hosting of the built React app |
| `src/server/webhook.ts` | Webhook message/status processing (persist + emit) |
| `vite.config.mts` | Vite build config (React, Tailwind v4, dev proxy to Express) |
| `index.html` | React SPA entry document |
| `src/main.tsx` / `src/App.tsx` | React bootstrap (fetch initial data → render dashboard) |
| `src/db/index.ts` | DB client — **auto-detects MySQL or PostgreSQL** from `DATABASE_URL` |
| `src/db/schema.ts` | Drizzle schema (PostgreSQL flavor used by the preview) |
| `src/db/schema.mysql.ts` | **Drop-in MySQL schema** (used for the assignment requirement) |
| `src/lib/campaign-runner.ts` | Rate limiter, retry/backoff, demo replies, socket emits |
| `src/lib/whatsapp.ts` | Meta Graph API client (`sendTemplateMessage`, `sendTextMessage`) |
| `src/lib/socket-server.ts` | Shared Socket.IO server singleton + typed emitters |
| `src/lib/socket-client.ts` | Browser Socket.IO singleton |
| `src/components/Dashboard.tsx` | App shell (tabs, connection state, REST polling fallback) |
| `src/components/ChatView.tsx` | Live chat (real-time incoming replies) |
| `src/components/CampaignPanel.tsx` | "Send Campaign" form + progress + delivery logs |
| `src/components/SettingsPanel.tsx` | WhatsApp credentials UI (stored in DB) |

---

## 🗄️ Database (MySQL)

The contact list, sent-message logs and incoming webhook messages are stored in 5 tables:

- `campaigns` — one row per bulk-send request (template, totals, status)
- `contacts` — contact list (phone, name, unread count, last message)
- `message_logs` — every outgoing message with status (`queued → sent → delivered → read / failed`)
- `incoming_messages` — every webhook message from customers
- `app_settings` — runtime WhatsApp credentials (key/value)

**MySQL DDL:**

```sql
CREATE DATABASE whatsapp_hub CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE campaigns (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  template_name VARCHAR(255) NOT NULL,
  body_text TEXT NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'en_US',
  mode VARCHAR(16) NOT NULL DEFAULT 'simulated',
  demo_replies TINYINT(1) NOT NULL DEFAULT 1,
  total INT NOT NULL DEFAULT 0,
  sent INT NOT NULL DEFAULT 0,
  failed INT NOT NULL DEFAULT 0,
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE contacts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  phone VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(255) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  unread_count INT NOT NULL DEFAULT 0,
  last_message_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_contacts_phone (phone)
);

CREATE TABLE message_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  campaign_id INT NULL,
  contact_id INT NULL,
  kind VARCHAR(16) NOT NULL DEFAULT 'template',
  `to` VARCHAR(32) NOT NULL,
  template_name VARCHAR(255) NOT NULL,
  body TEXT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'queued',
  meta_message_id VARCHAR(128) NULL,
  error TEXT NULL,
  sent_at DATETIME NULL,
  delivered_at DATETIME NULL,
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE SET NULL,
  FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE SET NULL,
  INDEX idx_logs_campaign (campaign_id),
  INDEX idx_logs_to (`to`)
);

CREATE TABLE incoming_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  `from` VARCHAR(32) NOT NULL,
  `to` VARCHAR(32) NOT NULL,
  type VARCHAR(32) NOT NULL DEFAULT 'text',
  body TEXT NULL,
  meta_message_id VARCHAR(128) NULL,
  `timestamp` DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_incoming_from (`from`)
);

CREATE TABLE app_settings (
  `key` VARCHAR(64) PRIMARY KEY,
  value TEXT NULL
);
```

### Switching to MySQL (zero code changes — auto-detect)

`src/db/index.ts` **auto-detects the driver from the `DATABASE_URL` protocol at runtime**:

| URL starts with | Driver | Schema |
| --- | --- | --- |
| `mysql://` or `mysql2://` | `drizzle-orm/mysql2` + `mysql2` | `src/db/schema.mysql.ts` |
| `postgresql://` or `postgres://` | `drizzle-orm/node-postgres` + `pg` | `src/db/schema.ts` |

```bash
# 1. Ensure mysql2 is installed (both drivers ship in package.json)
npm i mysql2

# 2. Point .env at MySQL — nothing else changes in the app code:
DATABASE_URL=mysql://root:root@localhost:3306/whatsapp_hub

# 3. Update drizzle.config.json (used by drizzle-kit only) → "dialect": "mysql"
# 4. Push the schema
npx drizzle-kit push
```

The preview sandbox runs PostgreSQL; when you clone the repo and set a MySQL URL, every import of `@/db` automatically uses MySQL.

---

## 🚀 Running the app

```bash
npm install
# create .env (see below)
npx drizzle-kit push        # create tables
npm run dev                 # backend :3001 + React app :5173 (proxied together)
```

`npm run dev` starts **two processes** via `concurrently`:

| Process | URL | What it is |
| --- | --- | --- |
| Express + Socket.IO backend (`tsx watch server.ts`) | `http://localhost:3001` | All `/api/*`, `/webhook/*`, `/campaign/*` routes |
| React dev server (`vite`) | `http://localhost:5173` | Hot-reloaded UI; proxies API & Socket.IO to :3001 |

Open **http://localhost:5173** in development.

Production (single process, one port):

```bash
npm run build                 # tsc typecheck + vite build → dist/
npm start                     # Express serves the built React app + API on :3000
```

### Environment variables (`.env`)

### Environment variables (`.env`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | ✅ | MySQL (or Postgres) connection string |
| `WHATSAPP_TOKEN` | live mode | System-user access token from Meta |
| `WHATSAPP_PHONE_NUMBER_ID` | live mode | Phone number ID (test number) |
| `WHATSAPP_VERIFY_TOKEN` | webhook | Your chosen webhook verify token (default: `dev-verify-token`) |
| `WHATSAPP_APP_SECRET` | optional | Enables HMAC (`X-Hub-Signature-256`) verification |
| `WHATSAPP_API_VERSION` | optional | Graph API version (default `v21.0`) |
| `WHATSAPP_RATE_LIMIT_MS` | optional | Delay between sends (default `900`) |
| `DEMO_REPLY_DELAY_MS` | optional | Base delay for simulated customer replies (default `6000`) |

> Without a token the app runs in **simulation mode**: messages are logged as `demo`, and fake customer replies flow through the same webhook pipeline so you can see the live chat working. Credentials can also be entered from the dashboard (**⚙ Settings**) and are stored in MySQL.

---

## 🧪 Testing the webhook with Ngrok

1. **Start the app** and expose the backend port:

   ```bash
   # Development: the Express backend runs on :3001
   npm run dev
   ngrok http 3001

   # Or production-style (single port, serves app + API):
   npm run build && npm start
   ngrok http 3000
   ```

2. **Meta setup** — in [Meta for Developers](https://developers.facebook.com/):
   - Create an app → add the **WhatsApp** product.
   - Add a test phone number (WhatsApp Business Platform → API Setup) → copy the **Phone number ID** and the temporary **access token** (or create a permanent system-user token).
   - Paste them in the app's ⚙ Settings (or `.env`).

3. **Subscribe the webhook** (App → WhatsApp → Configuration):

   ```text
   Callback URL:  https://<your-id>.ngrok-free.app/webhook/whatsapp
   Verify token:  dev-verify-token   (or your WHATSAPP_VERIFY_TOKEN)
   ```

   The app answers the `hub.mode=subscribe` handshake with `hub.challenge`.

4. **Add field subscriptions**: `messages` (incoming messages) and optionally `message_delivery_statuses`.

5. **Test** — send any message from a phone to your test number, and watch it appear in **Live Chat** instantly (Socket.IO). You can also simulate the payload locally:

   ```bash
   curl -X POST http://localhost:3000/webhook/whatsapp \
     -H "Content-Type: application/json" \
     -d '{
       "entry":[{"changes":[{"value":{
         "metadata":{"display_phone_number":"15551231234"},
         "contacts":[{"profile":{"name":"Jane Doe"},"wa_id":"15557778888"}],
         "messages":[{"from":"15557778888","id":"wamid.TEST1","timestamp":"'"$(date +%s)"'","type":"text","text":{"body":"Hi! I saw your ad."}}]
       }}]}]
     }'
   ```

6. **Webhook verification handshake** (what Meta performs):

   ```bash
   curl "http://localhost:3000/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=dev-verify-token&hub.challenge=12345"
   # → 12345
   ```

---

## 📡 API reference

### `POST /campaign/send` — bulk sender

```json
{
  "phoneNumbers": ["15551234567", "15559876543"],
  "templateName": "hello_world",
  "language": "en_US",
  "bodyText": "Spring sale!",
  "name": "Spring wave 1",
  "demoReplies": true
}
```

- ✅ Max **50 numbers** per request (returns `400` above the limit)
- ✅ Deduplicates & normalizes numbers
- ✅ Responds immediately with `campaignId`; sending continues in the background at ~1 message/sec with up to 3 attempts and exponential backoff per message
- Live progress streams via Socket.IO (`campaign:update`, `log:update`)

### `GET/POST /webhook/whatsapp`

- `GET` → verify-token handshake (`hub.mode`, `hub.verify_token`, `hub.challenge`)
- `POST` → processes `value.messages` (incoming) and `value.statuses` (delivery updates); optional HMAC check when `WHATSAPP_APP_SECRET` is set; returns `{ "success": true }` immediately (Meta requires fast 200s)

### Other endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/conversations` | All conversations with unread counts |
| `GET /api/conversations/:phone/messages` | Merged outbound + inbound thread |
| `POST /api/conversations/:phone/read` | Reset unread badge |
| `POST /api/messages/send-text` | Manual chat reply `{ to, text }` |
| `GET /api/campaigns` | Campaign list |
| `GET /api/campaigns/:id/logs` | Per-campaign delivery log |
| `GET/POST /api/settings` | Read/save WhatsApp credentials (masked) |
| `GET /api/socketio` / `GET /api/socket` | Socket.IO bootstrap |
| `GET /api/health` | Healthcheck |

### Socket.IO events (path `/api/socket`)

| Event | Payload | When |
| --- | --- | --- |
| `message:new` | `{ message, conversation }` | Customer message received via webhook |
| `log:update` | `{ log }` | Outgoing message status changed |
| `campaign:update` | `{ campaign }` | Campaign progress changed |
| `connected` | `{ id }` | Client socket connected |

If the WebSocket is unavailable (e.g. a proxy blocks upgrades), the UI automatically falls back to 3-second REST polling — the chat still updates without refresh.

---

## 📤 Pushing to GitHub

```bash
git init
git add .
git commit -m "WhatsApp marketing & webhooks microservice"
git branch -M main
git remote add origin https://github.com/<you>/whatsapp-campaign-hub.git
git push -u origin main
```

**Before submitting:** replace the video link at the top of this README with your Loom/Zoom walkthrough, and mention in it: (1) code architecture, (2) MySQL schema, (3) a live demo of sending a campaign and receiving a webhook reply in real time.
