# WhatsApp Marketing & Webhooks Microservice

> **Required video walkthrough:** [Watch the demo](https://www.loom.com/share/REPLACE_WITH_YOUR_VIDEO_ID)
>
> Before submission, replace the placeholder above with your Loom/Zoom link. The recording should show the architecture, MySQL tables, sending a campaign, and a webhook reply appearing in Live Chat without refreshing.

Full-stack TypeScript application for sending WhatsApp template campaigns and receiving customer replies in real time.

- **Backend:** Node.js, Express, Drizzle ORM, Socket.IO
- **Frontend:** React, Vite, Tailwind CSS
- **Database:** **MySQL only** (`mysql2`); there is no PostgreSQL fallback
- **WhatsApp:** Meta WhatsApp Cloud API / Graph API

Public repository: <https://github.com/codebymeen/whatsapp-marketing-microservice>

## Requirements checklist

| Requirement | Implementation |
| --- | --- |
| Strict MySQL persistence | `src/db/index.ts` rejects non-MySQL URLs; `src/db/schema.ts` defines all MySQL tables |
| Meta Graph API integration | `src/lib/whatsapp.ts` sends template and free-form text messages |
| Secure webhook | `GET/POST /webhook/whatsapp`; verify-token handshake and HMAC-SHA256 request verification |
| Bulk sender | `POST /campaign/send`; validates up to 50 unique numbers and queues sequential sends |
| Rate limiting | One process-wide queue, configurable delay, timeout, and transient-error retry/backoff |
| Socket.IO | Incoming messages emit `message:new`; status/campaign changes are also emitted |
| Campaign dashboard | React form calls `/campaign/send` and displays live progress/logs |
| Live chat | Socket.IO client displays replies immediately, with REST polling as a fallback |

## Architecture

```text
React dashboard (:5173 in development)
        │ REST + Socket.IO
        ▼
Express API (:3001 in development)
        ├── POST /campaign/send
        │       └── sequential campaign queue
        │               └── Meta Graph API /{phone-number-id}/messages
        ├── GET/POST /webhook/whatsapp
        │       ├── verification token / HMAC validation
        │       ├── persist message or delivery status in MySQL
        │       └── emit Socket.IO event
        └── dashboard REST endpoints
                │
                ▼
              MySQL
```

## Important files

| File | Purpose |
| --- | --- |
| `server.ts` | Express routes, secure webhook, campaign API, chat APIs, and production static hosting |
| `src/db/index.ts` | Typed MySQL-only connection pool and Drizzle client |
| `src/db/schema.ts` | MySQL schema |
| `drizzle.config.ts` | MySQL Drizzle Kit configuration |
| `src/lib/whatsapp.ts` | Meta Graph API functions, timeout, and API error handling |
| `src/lib/campaign-runner.ts` | Sequential queue, rate limit, retry/backoff, persistence, live progress |
| `src/server/webhook.ts` | Incoming-message and delivery-status processing, deduplication, Socket.IO emits |
| `src/server/meta-signature.ts` | Constant-time `X-Hub-Signature-256` verification |
| `src/lib/socket-server.ts` | Socket.IO server and typed emitters |
| `src/components/CampaignPanel.tsx` | Send Campaign UI and delivery logs |
| `src/components/ChatView.tsx` | Real-time customer chat UI |
| `compose.yaml` | Optional local MySQL 8.4 container |

## MySQL database setup

MySQL is mandatory. `DATABASE_URL` must start with `mysql://`; the server fails at startup for PostgreSQL or any other protocol.

### Option A: Docker Compose

```bash
docker compose up -d mysql
cp .env.example .env
npm install
npm run db:push
```

The included container creates a `whatsapp_hub` database and exposes MySQL on `127.0.0.1:3306`. Its development credentials match `.env.example`:

```env
DATABASE_URL=mysql://root:root@127.0.0.1:3306/whatsapp_hub
```

### Option B: Existing MySQL installation

Create a UTF-8 database and an application user:

```sql
CREATE DATABASE whatsapp_hub
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'whatsapp_app'@'localhost' IDENTIFIED BY 'change-this-password';
GRANT ALL PRIVILEGES ON whatsapp_hub.* TO 'whatsapp_app'@'localhost';
FLUSH PRIVILEGES;
```

Then configure `.env`:

```env
DATABASE_URL=mysql://whatsapp_app:change-this-password@127.0.0.1:3306/whatsapp_hub
```

Create/update the tables from the canonical Drizzle schema:

```bash
npm install
npm run db:push
```

The schema contains:

- `campaigns` — bulk campaign and progress totals
- `contacts` — customer list, profile name, last activity, unread count
- `message_logs` — every outgoing template/text message and its sent/delivered/read/failed state
- `incoming_messages` — every customer webhook message; Meta message IDs are unique to make retries idempotent
- `app_settings` — optional dashboard-managed WhatsApp settings

## Environment configuration

```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | MySQL URL; no other database engine is accepted |
| `WHATSAPP_TOKEN` | Live sending | Meta system-user access token |
| `WHATSAPP_PHONE_NUMBER_ID` | Live sending | WhatsApp Business phone-number ID |
| `WHATSAPP_VERIFY_TOKEN` | Webhook setup | Private random value used by Meta's GET verification handshake |
| `WHATSAPP_APP_SECRET` | Live webhook | Meta app secret used to validate `X-Hub-Signature-256` |
| `WHATSAPP_API_VERSION` | No | Graph API version, default `v21.0` |
| `WHATSAPP_RATE_LIMIT_MS` | No | Minimum delay between recipients, default `900` ms |
| `WHATSAPP_REQUEST_TIMEOUT_MS` | No | Graph request timeout, default `15000` ms |
| `DEMO_REPLY_DELAY_MS` | No | Delay before simulated customer replies |
| `HOSTNAME` / `PORT` | No | Server bind address and port |

If the token or phone-number ID is missing, sending uses **simulation mode**. It still writes campaigns/messages to MySQL and emits Socket.IO events, but it does not contact Meta. In live mode, `WHATSAPP_APP_SECRET` is mandatory for webhook POST requests; the endpoint fails closed if it is absent.

For production, prefer environment variables from a secret manager rather than saving credentials through the dashboard.

## Run the application

Development uses two processes:

```bash
npm run dev
```

- React/Vite: <http://localhost:5173>
- Express/Socket.IO: <http://localhost:3001>
- Vite proxies `/api`, `/campaign`, `/webhook`, and `/api/socket` to Express.

Production uses one server:

```bash
npm run build
PORT=3000 npm start
```

Open <http://localhost:3000>. Express serves the built React application and all APIs.

## Configure Meta WhatsApp Cloud API

1. Create or open an app at <https://developers.facebook.com/>.
2. Add the **WhatsApp** product.
3. In WhatsApp → API Setup, copy the access token and phone-number ID into `.env`.
4. Copy the app's secret from App Settings → Basic into `WHATSAPP_APP_SECRET`.
5. Choose a long random `WHATSAPP_VERIFY_TOKEN`; this is your own value, not a token supplied by Meta.
6. Restart the server after changing `.env`.
7. The template passed to `/campaign/send` must already be approved for the selected WhatsApp Business account and language.

The Graph request is sent to:

```text
POST https://graph.facebook.com/{version}/{phone-number-id}/messages
Authorization: Bearer {WHATSAPP_TOKEN}
```

## Test the webhook with Ngrok

### 1. Start the app and tunnel Express

```bash
npm run dev
ngrok http 3001
```

Use the HTTPS forwarding URL shown by Ngrok, for example:

```text
https://abc123.ngrok-free.app
```

### 2. Subscribe the webhook in Meta

In Meta for Developers → WhatsApp → Configuration:

```text
Callback URL: https://abc123.ngrok-free.app/webhook/whatsapp
Verify token:  the exact value of WHATSAPP_VERIFY_TOKEN
```

Subscribe to the `messages` field. Meta's GET handshake calls:

```text
GET /webhook/whatsapp?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
```

A local handshake test:

```bash
curl "http://localhost:3001/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=YOUR_VERIFY_TOKEN&hub.challenge=12345"
# Expected body: 12345
```

### 3. Send a real test reply

Send a WhatsApp message from a permitted recipient to the Meta test number. Meta signs the POST with the app secret. The server:

1. verifies `X-Hub-Signature-256` against the exact request bytes;
2. deduplicates and stores the message in MySQL;
3. updates the contact/unread count;
4. emits `message:new` through Socket.IO;
5. displays it instantly in **Live Chat**.

### 4. Signed local webhook test

When `WHATSAPP_APP_SECRET` is configured, an unsigned curl request is correctly rejected with HTTP `401`. Generate a valid local signature as follows:

```bash
export WHATSAPP_APP_SECRET='your-meta-app-secret'
PAYLOAD='{"object":"whatsapp_business_account","entry":[{"changes":[{"field":"messages","value":{"metadata":{"display_phone_number":"15551231234"},"contacts":[{"profile":{"name":"Jane Doe"},"wa_id":"15557778888"}],"messages":[{"from":"15557778888","id":"wamid.LOCAL_TEST_1","timestamp":"1735689600","type":"text","text":{"body":"Hi! I saw your campaign."}}]}}]}]}'
SIGNATURE="sha256=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$WHATSAPP_APP_SECRET" -hex | sed 's/^.* //')"

curl -i -X POST http://localhost:3001/webhook/whatsapp \
  -H 'Content-Type: application/json' \
  -H "X-Hub-Signature-256: $SIGNATURE" \
  --data-binary "$PAYLOAD"
```

In simulation mode with no app secret, local webhook payloads may be posted unsigned for development. Real/live mode never accepts unsigned webhook traffic.

An end-to-end Socket.IO test script is also included. It signs the request automatically when `WHATSAPP_APP_SECRET` is exported:

```bash
BASE=http://127.0.0.1:3001 node scripts/socket-e2e-test.cjs
```

## API reference

### `POST /campaign/send`

Accepts **1–50 unique valid phone numbers**. It returns HTTP `202` immediately; a shared background queue sends recipients sequentially.

```json
{
  "phoneNumbers": ["15551234567", "15559876543"],
  "templateName": "spring_offer",
  "language": "en_US",
  "bodyText": "25% off this week",
  "name": "Spring promotion",
  "demoReplies": true
}
```

`bodyText`, when present, is sent as the first body parameter (`{{1}}`) of the approved template. The sender retries HTTP `429`, HTTP `5xx`, network, and timeout failures up to three attempts. Non-transient Meta validation errors are not retried.

### `GET /webhook/whatsapp`

Meta verify-token handshake. Returns `hub.challenge` only when mode and token are valid.

### `POST /webhook/whatsapp`

Receives WhatsApp Business Account `messages` and `statuses`. Incoming messages are stored before Socket.IO emission. Status events update `message_logs` with sent, delivered, read, or failed state. Out-of-order callbacks cannot regress a read message back to delivered.

### Dashboard/chat endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | MySQL and Socket.IO health check |
| `GET /api/campaigns` | Recent campaigns |
| `GET /api/campaigns/:id/logs` | Delivery logs for one campaign |
| `GET /api/conversations` | Contact conversation summaries |
| `GET /api/conversations/:phone/messages` | Merged incoming/outgoing thread |
| `POST /api/conversations/:phone/read` | Clear unread count |
| `POST /api/messages/send-text` | Send a free-form customer-service reply |
| `GET /api/settings` | Credential/configuration state (secrets are masked) |
| `POST /api/settings` | Save optional runtime WhatsApp settings in MySQL |

## Socket.IO events

Socket.IO uses path `/api/socket`.

| Event | Purpose |
| --- | --- |
| `connected` | Confirms a new Socket.IO client connection |
| `message:new` | New incoming customer message and updated conversation |
| `log:update` | Outgoing message delivery status changed |
| `campaign:update` | Campaign progress changed |

The React client uses Socket.IO first and switches to three-second REST polling if a proxy blocks the WebSocket connection.

## Validation commands

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

A real MySQL instance is required for `npm run db:push`, server startup, and the end-to-end Socket.IO test.

## Submission checklist

- [x] Backend and frontend source code are in the public GitHub repository
- [x] MySQL-only persistence is configured and documented
- [x] Secure Meta webhook and Ngrok testing steps are documented
- [x] Bulk sender, rate limit, Socket.IO, campaign UI, and live chat are implemented
- [ ] Replace the placeholder video URL at the top with the final walkthrough
- [ ] Demonstrate a real Meta test-number flow (or clearly identify simulation mode) in the video
