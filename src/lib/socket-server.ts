import type { Server as NetServer } from "node:http";
import { Server as IOServer } from "socket.io";
import type {
  Campaign,
  ClientToServerEvents,
  IncomingMessage,
  Conversation,
  MessageLog,
  ServerToClientEvents,
} from "./types";

type WhatsAppIO = IOServer<ClientToServerEvents, ServerToClientEvents>;

const globalWithIO = globalThis as typeof globalThis & {
  __whatsappIO?: WhatsAppIO;
};

/** Returns the shared Socket.IO server (null until attached at boot). */
export function getSocketServer(): WhatsAppIO | null {
  return globalWithIO.__whatsappIO ?? null;
}

/**
 * Creates (once) the Socket.IO server and attaches it to the given Node HTTP
 * server. Called by the Express entrypoint (`server.ts`) at startup.
 */
export function attachSocketServer(httpServer: NetServer): WhatsAppIO {
  const existing = globalWithIO.__whatsappIO;
  if (existing) return existing;

  const io = new IOServer<ClientToServerEvents, ServerToClientEvents>(
    httpServer,
    {
      path: "/api/socket",
      cors: { origin: "*" },
      transports: ["websocket", "polling"],
    },
  );

  io.on("connection", (socket) => {
    console.log(`[socket] client connected: ${socket.id}`);
    socket.emit("connected", { id: socket.id });
    socket.on("disconnect", () => {
      console.log(`[socket] client disconnected: ${socket.id}`);
    });
  });

  globalWithIO.__whatsappIO = io;
  console.log("[socket] Socket.IO server attached at /api/socket");
  return io;
}

/* ---------------------------------------------------------------- */
/* Typed emitters — called from the webhook / campaign runner.      */
/* ---------------------------------------------------------------- */

export function emitMessageNew(data: {
  message: IncomingMessage;
  conversation: Conversation;
}) {
  const io = getSocketServer();
  if (io) io.emit("message:new", data);
}

export function emitLogUpdate(data: { log: MessageLog }) {
  const io = getSocketServer();
  if (io) io.emit("log:update", data);
}

export function emitCampaignUpdate(data: { campaign: Campaign }) {
  const io = getSocketServer();
  if (io) io.emit("campaign:update", data);
}
