// Mock backend for the multi-device demo: patient and volunteer phones on the same Wi-Fi.
//   npm run mock-server            (port 8787)
//   PORT=9000 SPEED=8 npm run mock-server
// In the app: Settings → Server → ws://<this laptop's LAN IP>:8787
//
// It runs the same simulation engine as the app's local demo mode and routes messages:
// call updates go to the socket that created the call, volunteer messages to that volunteer's socket.
// The backend team replaces this with the real system, keeping src/services/protocol.ts.

import { networkInterfaces } from 'node:os';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMsg, Outbound } from '../src/services/protocol';
import { SimEngine } from '../src/sim/engine';

const PORT = Number(process.env.PORT ?? 8787);
const engine = new SimEngine({ speed: Number(process.env.SPEED ?? 6) });
const wss = new WebSocketServer({ port: PORT });

const callSockets = new Map<string, WebSocket>();
const volunteerSockets = new Map<string, WebSocket>();

function route(out: Outbound[]) {
  for (const o of out) {
    const ws = 'call' in o.to ? callSockets.get(o.to.call) : volunteerSockets.get(o.to.volunteer);
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o.msg));
  }
}

wss.on('connection', (ws, req) => {
  console.log(`+ client ${req.socket.remoteAddress}`);
  ws.on('message', (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data)) as ClientMsg;
    } catch {
      return;
    }
    if (msg.type === 'call.create') callSockets.set(msg.call.id, ws);
    if (msg.type === 'call.watch') callSockets.set(msg.callId, ws);
    if (msg.type === 'volunteer.register') volunteerSockets.set(msg.profile.id, ws);
    if (msg.type !== 'volunteer.register') console.log(`  ${msg.type}`);
    route(engine.handle(msg));
    if (msg.type === 'call.create' || msg.type === 'call.watch') {
      const id = msg.type === 'call.create' ? msg.call.id : msg.callId;
      const view = engine.viewFor(id);
      if (view) ws.send(JSON.stringify({ type: 'call.updated', view }));
    }
  });
  ws.on('close', () => {
    for (const [k, s] of callSockets) if (s === ws) callSockets.delete(k);
    for (const [k, s] of volunteerSockets) if (s === ws) volunteerSockets.delete(k);
  });
});

setInterval(() => route(engine.tick()), 1000);

const ips = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i!.address);
console.log(`Altyn Minut mock server on port ${PORT}`);
for (const ip of ips) console.log(`  In the app: Settings → Server → ws://${ip}:${PORT}`);
