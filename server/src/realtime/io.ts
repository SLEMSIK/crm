import type { Server as HttpServer } from 'node:http';
import { parseCookie } from 'cookie';
import { Server } from 'socket.io';
import { and, eq } from 'drizzle-orm';
import {
  MESSENGER_CLIENT_EVENTS,
  SOCKET_EVENTS,
  shortName,
  typingEventSchema,
  type ChatTypingEvent,
  type PresenceEvent,
} from '@crm/shared';
import { db } from '../db';
import { chatMembers, users } from '../db/schema';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { ACCESS_COOKIE, authenticateAccessToken } from '../services/sessions';

let io: Server | null = null;

export const userRoom = (userId: string) => `user:${userId}`;
export const departmentRoom = (departmentId: string) => `department:${departmentId}`;
export const roleRoom = (role: string) => `role:${role}`;
const sessionRoom = (sessionId: string) => `session:${sessionId}`;
export const chatRoom = (chatId: string) => `chat:${chatId}`;

// ───── Присутствие в сети ─────

/** Сколько сокетов (вкладок и устройств) открыто у пользователя. */
const connections = new Map<string, number>();
const offlineTimers = new Map<string, NodeJS.Timeout>();
/** Перезагрузка страницы не должна мигать статусом «не в сети». */
const OFFLINE_GRACE_MS = 4_000;
const TYPING_THROTTLE_MS = 1_500;

export const isOnline = (userId: string): boolean => connections.has(userId);
export const onlineUserIds = (): string[] => [...connections.keys()];

function emitPresence(event: PresenceEvent): void {
  io?.emit(SOCKET_EVENTS.presence, event);
}

function userConnected(userId: string): void {
  const timer = offlineTimers.get(userId);
  if (timer) {
    clearTimeout(timer);
    offlineTimers.delete(userId);
  }
  const count = connections.get(userId) ?? 0;
  connections.set(userId, count + 1);
  if (count === 0 && !timer) emitPresence({ userId, online: true, lastSeenAt: null });
}

function userDisconnected(userId: string): void {
  const count = (connections.get(userId) ?? 1) - 1;
  if (count > 0) {
    connections.set(userId, count);
    return;
  }
  // Пользователь остаётся «в сети», пока не истечёт короткая пауза.
  connections.set(userId, 0);
  const timer = setTimeout(() => {
    offlineTimers.delete(userId);
    if ((connections.get(userId) ?? 0) > 0) return;
    connections.delete(userId);
    const lastSeenAt = new Date();
    try {
      db.update(users).set({ lastSeenAt }).where(eq(users.id, userId)).run();
    } catch {
      // База могла закрыться при остановке сервера.
    }
    emitPresence({ userId, online: false, lastSeenAt: lastSeenAt.toISOString() });
  }, OFFLINE_GRACE_MS);
  timer.unref();
  offlineTimers.set(userId, timer);
}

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
      socket.data.userName = shortName(user);
      void socket.join(userRoom(user.id));
      // Комнаты чатов: в них приходят сообщения, прочтения и «печатает».
      const memberships = db
        .select({ chatId: chatMembers.chatId })
        .from(chatMembers)
        .where(eq(chatMembers.userId, user.id))
        .all();
      for (const row of memberships) void socket.join(chatRoom(row.chatId));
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

  io.on('connection', (socket) => {
    const userId = socket.data.userId as string;
    userConnected(userId);
    socket.on('disconnect', () => userDisconnected(userId));

    const lastTyping = new Map<string, number>();
    socket.on(MESSENGER_CLIENT_EVENTS.typing, (raw: unknown) => {
      const parsed = typingEventSchema.safeParse(raw);
      if (!parsed.success) return;
      const { chatId, threadRootId } = parsed.data;
      const now = Date.now();
      if (now - (lastTyping.get(chatId) ?? 0) < TYPING_THROTTLE_MS) return;
      lastTyping.set(chatId, now);
      // Членство проверяется по базе: из чата могли исключить секунду назад.
      const member = db
        .select({ userId: chatMembers.userId })
        .from(chatMembers)
        .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)))
        .get();
      if (!member) return;
      const event: ChatTypingEvent = {
        chatId,
        userId,
        name: String(socket.data.userName ?? ''),
        threadRootId,
      };
      socket.to(chatRoom(chatId)).emit(SOCKET_EVENTS.chatTyping, event);
    });
  });

  return io;
}

/** Событие всем участникам чата, которые сейчас на связи. */
export function emitToChat(chatId: string, event: string, payload: unknown): void {
  io?.to(chatRoom(chatId)).emit(event, payload);
}

/** Сокеты пользователя входят в комнату чата (добавили в чат) или покидают её. */
export function joinChatRoom(userId: string, chatId: string): void {
  io?.in(userRoom(userId)).socketsJoin(chatRoom(chatId));
}

export function leaveChatRoom(userId: string, chatId: string): void {
  io?.in(userRoom(userId)).socketsLeave(chatRoom(chatId));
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
