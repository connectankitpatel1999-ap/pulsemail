import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { verifyAuthToken } from '../middleware/auth';
import { autopilotEvents, type VerificationProgressEvent } from '../services/autopilotEvents';

export function attachAutopilotWebSocket(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws/autopilot' });

  wss.on('connection', (socket, req) => {
    const reqUrl = new URL(req.url || '/ws/autopilot', 'http://localhost');
    const token = reqUrl.searchParams.get('token') || '';
    const user = token ? verifyAuthToken(token) : null;

    if (!user) {
      socket.close(4001, 'Unauthorized');
      return;
    }

    socket.send(JSON.stringify({ type: 'connected', userId: user.id }));

    const onProgress = (payload: VerificationProgressEvent) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'verification:progress', payload }));
      }
    };

    autopilotEvents.on('verification:progress', onProgress);
    socket.on('close', () => {
      autopilotEvents.off('verification:progress', onProgress);
    });
  });

  return wss;
}
