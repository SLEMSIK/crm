import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { SOCKET_EVENTS } from '@crm/shared';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { ACCESS_COOKIE, authenticateAccessToken } from '../services/sessions';

let io: Server | null = null;

export const userRoom = (userId: string) => `user:${userId}`;
export const departmentRoom = (departmentId: string) => `department:${departmentId}`;
export const roleRoom = (role: string) => `role:${role}`;
const sessionRoom = (sessionId: string) => `session:${sessionId}`;

export function initRealtime(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: { origin: env.CLIENT_URL, credentials: true },
    serveClient: false,
  });

  io.use((socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
      const { user, sessionId } = authenticateAccessToken(cookies[ACCESS_COOKIE]);
      socket.data.userId = user.id;
      void socket.join(userRoom(user.id));
      void socket.join(sessionRoom(sessionId));
      void socket.join(roleRoom(user.role));
      if (user.departmentId) void socket.join(departmentRoom(user.departmentId));
      next();
    } catch (error) {
      // Клиент по коду понимает, что нужно обновить токен и подключиться снова.
      const code = error instanceof AppError ? error.code : 'unauthorized';
      next(new Error(code));
    }
  });

  return io;
}

export function emitToUser(userId: string, event: string, payload: unknown): void {
  io?.to(userRoom(userId)).emit(event, payload);
}

/** Событие всем подключённым пользователям. */
export function emitToAll(event: string, payload: unknown): void {
  io?.emit(event, payload);
}

export function emitToDepartment(departmentId: string, event: string, payload: unknown): void {
  io?.to(departmentRoom(departmentId)).emit(event, payload);
}

/** Мгновенно выкидывает пользователя: событие клиенту и разрыв всех его сокетов. */
export function disconnectUser(userId: string, reason: string): void {
  if (!io) return;
  io.to(userRoom(userId)).emit(SOCKET_EVENTS.forceLogout, { reason });
  io.in(userRoom(userId)).disconnectSockets(true);
}

/** Разрывает сокеты одной сессии (выход на этом устройстве). */
export function disconnectSession(sessionId: string): void {
  io?.in(sessionRoom(sessionId)).disconnectSockets(true);
}

/** Завершённые сессии: сообщает их вкладкам о выходе и разрывает сокеты. */
export function disconnectSessions(sessionIds: string[], reason: string): void {
  if (!io) return;
  for (const sessionId of sessionIds) {
    io.to(sessionRoom(sessionId)).emit(SOCKET_EVENTS.forceLogout, { reason });
    io.in(sessionRoom(sessionId)).disconnectSockets(true);
  }
}

/** Пользователь сменил отдел — пересаживает его сокеты в новую комнату отдела. */
export function moveUserDepartment(userId: string, from: string | null, to: string | null): void {
  if (!io) return;
  if (from) io.in(userRoom(userId)).socketsLeave(departmentRoom(from));
  if (to) io.in(userRoom(userId)).socketsJoin(departmentRoom(to));
}

/** Событие сразу в несколько комнат; сокет, состоящий в нескольких, получит его один раз. */
export function emitToRooms(rooms: string[], event: string, payload: unknown): void {
  if (!io || rooms.length === 0) return;
  io.to(rooms).emit(event, payload);
}

/** Пользователю сменили роль — пересаживает его сокеты в комнату новой роли. */
export function moveUserRole(userId: string, from: string, to: string): void {
  if (!io || from === to) return;
  io.in(userRoom(userId)).socketsLeave(roleRoom(from));
  io.in(userRoom(userId)).socketsJoin(roleRoom(to));
}

export async function closeRealtime(): Promise<void> {
  await io?.close();
  io = null;
}
