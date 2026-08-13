/** Shared types used by both the server and the client. */

export type MessageStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "simulated";

export type CampaignStatus = "queued" | "sending" | "completed" | "failed";
export type CampaignMode = "simulated" | "live";

export interface Campaign {
  id: number;
  name: string;
  templateName: string;
  bodyText: string | null;
  language: string;
  mode: CampaignMode;
  demoReplies: boolean;
  total: number;
  sent: number;
  failed: number;
  status: CampaignStatus;
  createdAt: string;
}

export interface MessageLog {
  id: number;
  campaignId: number | null;
  contactId: number | null;
  kind: "template" | "text";
  to: string;
  templateName: string;
  body: string | null;
  status: MessageStatus;
  metaMessageId: string | null;
  error: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface IncomingMessage {
  id: number;
  from: string;
  to: string;
  type: string;
  body: string | null;
  metaMessageId: string | null;
  timestamp: string;
  createdAt: string;
}

export interface Conversation {
  phone: string;
  name: string | null;
  unread: number;
  lastMessageAt: string | null;
  lastBody: string | null;
}

export interface ThreadItem {
  id: string;
  direction: "in" | "out";
  body: string;
  type: string;
  status: string;
  timestamp: string;
}

export interface SocketConnectionPayload {
  id: string;
}

export interface ServerToClientEvents {
  connected: (data: SocketConnectionPayload) => void;
  "message:new": (data: {
    message: IncomingMessage;
    conversation: Conversation;
  }) => void;
  "log:update": (data: { log: MessageLog }) => void;
  "campaign:update": (data: { campaign: Campaign }) => void;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ClientToServerEvents {}

export function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

/* Loose DB row shapes — Drizzle infers `string` for varchar columns, so the
 * serializers accept those and cast to the stricter literal-union types. */

type DbCampaignRow = {
  id: number;
  name: string;
  templateName: string;
  bodyText: string | null;
  language: string;
  mode: string;
  demoReplies: boolean;
  total: number;
  sent: number;
  failed: number;
  status: string;
  createdAt: Date | string;
};

type DbLogRow = {
  id: number;
  campaignId: number | null;
  contactId: number | null;
  kind: string;
  to: string;
  templateName: string;
  body: string | null;
  status: string;
  metaMessageId: string | null;
  error: string | null;
  sentAt: Date | string | null;
  deliveredAt: Date | string | null;
  readAt: Date | string | null;
  createdAt: Date | string;
};

type DbIncomingRow = {
  id: number;
  from: string;
  to: string;
  type: string;
  body: string | null;
  metaMessageId: string | null;
  timestamp: Date | string;
  createdAt: Date | string;
};

export function serializeCampaign(row: DbCampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    templateName: row.templateName,
    bodyText: row.bodyText,
    language: row.language,
    mode: row.mode as CampaignMode,
    demoReplies: row.demoReplies,
    total: row.total,
    sent: row.sent,
    failed: row.failed,
    status: row.status as CampaignStatus,
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeLog(row: DbLogRow): MessageLog {
  return {
    id: row.id,
    campaignId: row.campaignId,
    contactId: row.contactId,
    kind: row.kind as MessageLog["kind"],
    to: row.to,
    templateName: row.templateName,
    body: row.body,
    status: row.status as MessageStatus,
    metaMessageId: row.metaMessageId,
    error: row.error,
    sentAt: toIso(row.sentAt),
    deliveredAt: toIso(row.deliveredAt),
    readAt: toIso(row.readAt),
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
  };
}

export function serializeIncoming(row: DbIncomingRow): IncomingMessage {
  return {
    id: row.id,
    from: row.from,
    to: row.to,
    type: row.type,
    body: row.body,
    metaMessageId: row.metaMessageId,
    timestamp: toIso(row.timestamp) ?? new Date().toISOString(),
    createdAt: toIso(row.createdAt) ?? new Date().toISOString(),
  };
}
