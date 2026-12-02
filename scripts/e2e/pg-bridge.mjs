// @ts-check
/**
 * Test-only WebSocket-to-TCP bridge, so the app's Neon driver (which speaks
 * Postgres over WebSocket) can reach the throwaway local Postgres.
 *
 * Both ends are fixed to 127.0.0.1 and the target port is chosen by the
 * caller, never by the client. Browsers always send an Origin header; the
 * Node driver does not, so any request with one is refused.
 */
import { connect } from "node:net";
import { WebSocketServer } from "ws";

const LOOPBACK = "127.0.0.1";

/**
 * @param {{ listenPort: number; targetPort: number }} options
 * @returns {Promise<{ port: number; close: () => Promise<void> }>}
 */
export function startPgBridge({ listenPort, targetPort }) {
  return new Promise((resolve, reject) => {
    const server = new WebSocketServer({
      host: LOOPBACK,
      port: listenPort,
      maxPayload: 16 * 1024 * 1024,
      verifyClient: ({ req }) => req.headers.origin === undefined,
    });
    server.once("error", reject);
    server.on("connection", (socket) => {
      const tcp = connect({ host: LOOPBACK, port: targetPort });
      socket.on("message", (data) => tcp.write(/** @type {Buffer} */ (data)));
      tcp.on("data", (chunk) => {
        if (socket.readyState === socket.OPEN) socket.send(chunk);
      });
      tcp.on("close", () => socket.close());
      tcp.on("error", () => socket.close());
      socket.on("close", () => tcp.destroy());
      socket.on("error", () => tcp.destroy());
    });
    server.once("listening", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : listenPort;
      resolve({
        port,
        close: () => new Promise((done) => {
          for (const client of server.clients) client.terminate();
          server.close(() => done());
        }),
      });
    });
  });
}
