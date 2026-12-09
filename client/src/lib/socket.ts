import type { Socket } from 'socket.io-client';

/** Сокет сессии: создаётся в useSocket, нужен там, где клиент сам шлёт события (печатает…). */
let current: Socket | null = null;

export function setSocket(socket: Socket | null): void {
  current = socket;
}

export function getSocket(): Socket | null {
  return current;
}
