import type { Campaign, Conversation, IncomingMessage, MessageLog } from "./types";

export type MessageNewPayload = {
  message: IncomingMessage;
  conversation: Conversation;
};
export type CampaignUpdatePayload = { campaign: Campaign };
export type LogUpdatePayload = { log: MessageLog };

type MessageNewHandler = (data: MessageNewPayload) => void;
type CampaignUpdateHandler = (data: CampaignUpdatePayload) => void;
type LogUpdateHandler = (data: LogUpdatePayload) => void;

/* Tiny in-app pub/sub. The Dashboard wires the socket once and forwards
 * events here, so any component can subscribe without a second socket. */

const messageHandlers = new Set<MessageNewHandler>();
const campaignHandlers = new Set<CampaignUpdateHandler>();
const logHandlers = new Set<LogUpdateHandler>();

export function onMessageNew(handler: MessageNewHandler) {
  messageHandlers.add(handler);
  return () => {
    messageHandlers.delete(handler);
  };
}

export function onCampaignUpdate(handler: CampaignUpdateHandler) {
  campaignHandlers.add(handler);
  return () => {
    campaignHandlers.delete(handler);
  };
}

export function onLogUpdate(handler: LogUpdateHandler) {
  logHandlers.add(handler);
  return () => {
    logHandlers.delete(handler);
  };
}

export function dispatchMessageNew(data: MessageNewPayload) {
  messageHandlers.forEach((h) => h(data));
}

export function dispatchCampaignUpdate(data: CampaignUpdatePayload) {
  campaignHandlers.forEach((h) => h(data));
}

export function dispatchLogUpdate(data: LogUpdatePayload) {
  logHandlers.forEach((h) => h(data));
}
