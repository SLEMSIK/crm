import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcrypt';

const BCRYPT_ROUNDS = 12;

export const hashPassword = (password: string) => bcrypt.hash(password, BCRYPT_ROUNDS);

export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

/** Случайный токен для ссылок и refresh-cookie (URL-безопасный). */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** В базе хранится только хеш токена — утечка базы не раскрывает сами токены. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
