import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAdminToken, verifyCitizenToken } from './auth.ts';

interface AdminSocket extends WebSocket {
  isAdminAuthed?: boolean;
  isAlive?: boolean;
}

interface CitizenSocket extends WebSocket {
  isAlive?: boolean;
  citizenCode?: string;
  complaintId?: string;
}

export type AdminRealtimeEvent =
  | { type: 'complaint:created'; complaint: Record<string, unknown> }
  | { type: 'complaint:updated'; complaint: Record<string, unknown> }
  | { type: 'complaint:location_updated'; complaint: Record<string, unknown> }
  | { type: 'complaint:deleted'; complaintId: string }
  | {
      type: 'admin:alert';
      alert: {
        notificationId?: number;
        notificationType: string;
        complaintId?: string | null;
        title: string;
        message: string;
        severity: 'info' | 'warning' | 'critical';
        createdAt: string;
      };
    }
  | { type: 'notification:updated'; notificationId: number; deliveryStatus: string };

export type CitizenRealtimeEvent = {
  type: 'citizen:notification';
  notification: {
    notificationId?: number;
    complaintId?: string | null;
    citizenCode?: string | null;
    notificationType: string;
    subject?: string | null;
    message: string;
    createdAt: string;
  };
};

const allAdminClients = new Set<AdminSocket>();
const authedAdminClients = new Set<AdminSocket>();
const citizenClients = new Set<CitizenSocket>();

export function getWebSocketStats(): {
  enabled: boolean;
  adminClients: number;
  authedAdminClients: number;
  citizenClients: number;
} {
  return {
    enabled: true,
    adminClients: allAdminClients.size,
    authedAdminClients: authedAdminClients.size,
    citizenClients: citizenClients.size,
  };
}

export function initAdminWebSocketServer(httpServer: HttpServer): void {
  const adminWss = new WebSocketServer({ noServer: true });
  const citizenWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];

    if (pathname === '/ws/admin') {
      adminWss.handleUpgrade(request, socket, head, (ws) => {
        adminWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/citizen') {
      citizenWss.handleUpgrade(request, socket, head, (ws) => {
        citizenWss.emit('connection', ws, request);
      });
    }
  });

  const heartbeatInterval = setInterval(() => {
    for (const raw of adminWss.clients) {
      const client = raw as AdminSocket;
      if (client.isAlive === false) {
        allAdminClients.delete(client);
        authedAdminClients.delete(client);
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch {
        // Ignore terminated sockets
      }
    }
    for (const raw of citizenWss.clients) {
      const client = raw as CitizenSocket;
      if (client.isAlive === false) {
        citizenClients.delete(client);
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch {
        // Ignore terminated sockets
      }
    }
  }, 30000);

  adminWss.on('close', () => clearInterval(heartbeatInterval));

  adminWss.on('connection', (rawWs) => {
    const ws = rawWs as AdminSocket;
    ws.isAlive = true;
    ws.isAdminAuthed = false;
    allAdminClients.add(ws);

    const authTimeout = setTimeout(() => {
      if (!ws.isAdminAuthed && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 8000);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString('utf8')) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const payload = verifyAdminToken(msg.token);
          if (payload) {
            ws.isAdminAuthed = true;
            authedAdminClients.add(ws);
            clearTimeout(authTimeout);
            ws.send(JSON.stringify({ type: 'auth:ok' }));
          } else {
            ws.send(JSON.stringify({ type: 'auth:error', error: 'Unauthorized' }));
            ws.close(4003, 'Unauthorized');
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      allAdminClients.delete(ws);
      authedAdminClients.delete(ws);
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
      allAdminClients.delete(ws);
      authedAdminClients.delete(ws);
    });
  });

  citizenWss.on('connection', (rawWs) => {
    const ws = rawWs as CitizenSocket;
    ws.isAlive = true;
    citizenClients.add(ws);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString('utf8')) as {
          type?: string;
          token?: string;
          complaintId?: string;
        };
        if (msg.type === 'subscribe') {
          if (typeof msg.token === 'string' && msg.token.trim()) {
            const payload = verifyCitizenToken(msg.token.trim());
            if (payload) {
              ws.citizenCode = payload.citizenCode;
            }
          }
          if (typeof msg.complaintId === 'string' && msg.complaintId.trim()) {
            ws.complaintId = msg.complaintId.trim().toUpperCase();
          }
          ws.send(
            JSON.stringify({
              type: 'subscribe:ok',
              citizenCode: ws.citizenCode || null,
              complaintId: ws.complaintId || null,
            })
          );
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      citizenClients.delete(ws);
    });

    ws.on('error', () => {
      citizenClients.delete(ws);
    });
  });
}

export function broadcastAdminEvent(event: AdminRealtimeEvent): void {
  const serialized = JSON.stringify(event);
  for (const client of authedAdminClients) {
    if (client.readyState === WebSocket.OPEN && client.isAdminAuthed) {
      try {
        client.send(serialized);
      } catch {
        // Ignore individual socket send error
      }
    }
  }
}

export function broadcastCitizenEvent(
  event: CitizenRealtimeEvent,
  target: { citizenCode?: string | null; complaintId?: string | null }
): void {
  const serialized = JSON.stringify(event);
  const targetCode = target.citizenCode?.trim();
  const targetComplaint = target.complaintId?.trim().toUpperCase();

  for (const client of citizenClients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const matchesCitizen = Boolean(targetCode && client.citizenCode === targetCode);
    const matchesComplaint = Boolean(targetComplaint && client.complaintId === targetComplaint);
    if (matchesCitizen || matchesComplaint) {
      try {
        client.send(serialized);
      } catch {
        // Ignore individual socket send error
      }
    }
  }
}
