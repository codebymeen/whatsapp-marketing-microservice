import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "./types";

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

/**
 * Shared Socket.IO client (singleton). Connects to the same-origin Express
 * server at path `/api/socket`. In development Vite proxies the upgrade to
 * the backend (see vite.config.ts); in production Express serves the app
 * and the socket on the same origin.
 */
export function getSocket(): AppSocket {
  if (typeof window === "undefined") {
    throw new Error("getSocket() can only be used in the browser");
  }
  if (!socket) {
    socket = io({
      path: "/api/socket",
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 8000,
    });
  }
  return socket;
}

/**
 * Kept for backwards compatibility with the dashboard wiring. With the
 * Express backend the Socket.IO server is attached at boot, so there is
 * nothing to bootstrap client-side anymore.
 */
export async function bootstrapSocketServer(): Promise<void> {
  await Promise.resolve();
}
