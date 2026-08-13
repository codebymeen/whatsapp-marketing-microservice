/* End-to-end socket test for the Express backend:
 * connect via websocket, POST a webhook payload, and verify the server
 * emits a realtime `message:new` event through Socket.IO. */
const crypto = require("node:crypto");
const { io } = require("socket.io-client");

const BASE = process.env.BASE || "http://127.0.0.1:3000";

async function main() {
  console.log(`1) connecting Socket.IO (websocket) to ${BASE} ...`);
  const socket = io(BASE, {
    path: "/api/socket",
    transports: ["websocket"],
    timeout: 6000,
    reconnection: false,
  });

  const gotEvent = new Promise((resolve, reject) => {
    socket.on("connected", (d) =>
      console.log("   connected:", JSON.stringify(d)),
    );
    socket.on("message:new", (d) => {
      console.log("   RECEIVED message:new:", JSON.stringify(d));
      resolve(d);
    });
    socket.on("connect_error", (e) =>
      reject(new Error("connect_error: " + e.message)),
    );
    setTimeout(
      () => reject(new Error("timeout waiting for message:new")),
      15000,
    );
  });

  console.log("2) POST fake Meta webhook payload ...");
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "123456789",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15551231234", phone_number_id: "999" },
              contacts: [{ profile: { name: "Test Customer" }, wa_id: "15557778888" }],
              messages: [
                {
                  from: "15557778888",
                  id: `wamid.TEST_${Date.now()}`,
                  timestamp: Math.floor(Date.now() / 1000).toString(),
                  type: "text",
                  text: { body: "Hi, I'm interested in your offer!" },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const rawBody = JSON.stringify(payload);
  const headers = { "Content-Type": "application/json" };
  if (process.env.WHATSAPP_APP_SECRET) {
    headers["X-Hub-Signature-256"] = `sha256=${crypto
      .createHmac("sha256", process.env.WHATSAPP_APP_SECRET)
      .update(rawBody)
      .digest("hex")}`;
  }

  const res = await fetch(`${BASE}/webhook/whatsapp`, {
    method: "POST",
    headers,
    body: rawBody,
  });
  console.log("   webhook POST status:", res.status, await res.text());

  const event = await gotEvent;
  if (!event || !event.message || event.message.body !== "Hi, I'm interested in your offer!") {
    throw new Error("unexpected event payload: " + JSON.stringify(event));
  }
  console.log("3) PASS — realtime emit through Socket.IO works under Express");
  socket.close();
  process.exit(0);
}

main().catch((err) => {
  console.error("FAIL:", err.message);
  process.exit(1);
});
