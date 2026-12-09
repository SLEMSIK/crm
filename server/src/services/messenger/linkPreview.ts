import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { eq, sql } from 'drizzle-orm';
import type { LinkPreview } from '@crm/shared';
import { db } from '../../db';
import { linkPreviews } from '../../db/schema';
import { logger } from '../../lib/logger';

const TIMEOUT_MS = 3_000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const CACHE_MS = 24 * 3_600_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Адреса, куда сервер ходить не должен: локальные, частные и служебные сети. */
const blocked = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv4');
}
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 0) return false;
  // IPv4, записанный как IPv6 (::ffff:127.0.0.1), проверяется как IPv4.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped?.[1]) return !blocked.check(mapped[1], 'ipv4');
  return !blocked.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

interface Target {
  url: URL;
  address: string;
  family: 4 | 6;
}

/** Разбирает адрес и находит IP; null — адрес ведёт во внутреннюю сеть или некорректен. */
async function resolveTarget(raw: string): Promise<Target | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && !['80', '443'].includes(url.port)) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  try {
    const addresses = net.isIP(host)
      ? [{ address: host, family: net.isIP(host) }]
      : await dns.lookup(host, { all: true });
    // Достаточно одного внутреннего адреса, чтобы отказаться от запроса.
    if (addresses.length === 0 || addresses.some((item) => !isPublicAddress(item.address))) {
      return null;
    }
    const first = addresses[0];
    if (!first) return null;
    return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
  } catch {
    return null;
  }
}

interface Fetched {
  body: Buffer;
  contentType: string;
  finalUrl: string;
}

/**
 * GET с защитой от SSRF: соединение идёт строго на проверенный IP (без повторного
 * разрешения имени), редиректы проверяются заново, размер и время ограничены.
 */
async function safeGet(raw: string, maxBytes: number, accept: string): Promise<Fetched | null> {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const target = await resolveTarget(current);
    if (!target) return null;
    const result = await requestOnce(target, maxBytes, accept);
    if (!result) return null;
    if ('redirect' in result) {
      try {
        current = new URL(result.redirect, target.url).toString();
      } catch {
        return null;
      }
      continue;
    }
    return { ...result, finalUrl: target.url.toString() };
  }
  return null;
}

function requestOnce(
  target: Target,
  maxBytes: number,
  accept: string,
): Promise<{ body: Buffer; contentType: string } | { redirect: string } | null> {
  return new Promise((resolve) => {
    const client = target.url.protocol === 'https:' ? https : http;
    const request = client.request(
      target.url,
      {
        method: 'GET',
        timeout: TIMEOUT_MS,
        headers: {
          Accept: accept,
          'Accept-Language': 'ru,en;q=0.8',
          'User-Agent': 'Mozilla/5.0 (compatible; LinkPreviewBot/1.0)',
        },
        // Имя уже разрешено и проверено: соединяемся именно с этим адресом.
        // Node при autoSelectFamily просит список адресов (all: true) — отвечаем в нужной форме.
        lookup: (_host, options, callback) => {
          if (typeof options === 'object' && options.all) {
            (
              callback as (
                error: Error | null,
                addresses: { address: string; family: number }[],
              ) => void
            )(null, [{ address: target.address, family: target.family }]);
            return;
          }
          (callback as (error: Error | null, address: string, family: number) => void)(
            null,
            target.address,
            target.family,
          );
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          resolve({ redirect: response.headers.location });
          return;
        }
        if (status < 200 || status >= 300) {
          response.resume();
          resolve(null);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            // Для страницы достаточно начала документа; картинка сверх лимита отбрасывается.
            request.destroy();
            resolve(
              accept.startsWith('text/html')
                ? {
                    body: Buffer.concat(chunks),
                    contentType: String(response.headers['content-type'] ?? ''),
                  }
                : null,
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({
            body: Buffer.concat(chunks),
            contentType: String(response.headers['content-type'] ?? ''),
          }),
        );
        response.on('error', () => resolve(null));
      },
    );
    const timer = setTimeout(() => {
      request.destroy();
      resolve(null);
    }, TIMEOUT_MS);
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
    request.on('close', () => clearTimeout(timer));
    request.end();
  });
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  mdash: '—',
  ndash: '–',
};

function decode(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/\s+/g, ' ')
    .trim();
}

function metaContent(html: string, keys: string[]): string {
  for (const key of keys) {
    const tag = new RegExp(`<meta\\b[^>]*(?:property|name)=["']${key}["'][^>]*>`, 'i').exec(
      html,
    )?.[0];
    const content = tag ? /content=["']([^"']*)["']/i.exec(tag)?.[1] : undefined;
    if (content) return decode(content);
  }
  return '';
}

function decodeBody(body: Buffer, contentType: string): string {
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

async function loadPreview(url: string): Promise<LinkPreview | null> {
  const fetched = await safeGet(url, MAX_HTML_BYTES, 'text/html,application/xhtml+xml');
  if (!fetched || !/text\/html|application\/xhtml/i.test(fetched.contentType)) return null;
  const html = decodeBody(fetched.body, fetched.contentType);
  const title =
    metaContent(html, ['og:title', 'twitter:title']) ||
    decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '');
  if (!title) return null;
  const rawImage = metaContent(html, ['og:image', 'og:image:url', 'twitter:image']);
  let image: string | null = null;
  if (rawImage) {
    try {
      const absolute = new URL(rawImage, fetched.finalUrl);
      if (absolute.protocol === 'http:' || absolute.protocol === 'https:') {
        image = absolute.toString();
      }
    } catch {
      image = null;
    }
  }
  return {
    url,
    title: title.slice(0, 200),
    description: metaContent(html, ['og:description', 'description', 'twitter:description']).slice(
      0,
      300,
    ),
    siteName:
      metaContent(html, ['og:site_name']).slice(0, 80) || new URL(fetched.finalUrl).hostname,
    image,
  };
}

/** Карточка из кеша: undefined — ещё не запрашивали, null — у страницы нет данных. */
export function cachedPreview(url: string): LinkPreview | null | undefined {
  const row = db.select().from(linkPreviews).where(eq(linkPreviews.url, url)).get();
  if (!row || Date.now() - row.fetchedAt.getTime() > CACHE_MS) return undefined;
  return row.data;
}

const inFlight = new Map<string, Promise<LinkPreview | null>>();

/** Карточка ссылки: из кеша или с сайта. Ошибки и внутренние адреса дают null. */
export function getLinkPreview(url: string): Promise<LinkPreview | null> {
  const cached = cachedPreview(url);
  if (cached !== undefined) return Promise.resolve(cached);
  const running = inFlight.get(url);
  if (running) return running;
  const task = loadPreview(url)
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'Не удалось получить карточку ссылки');
      return null;
    })
    .then((data) => {
      db.insert(linkPreviews)
        .values({ url, data, fetchedAt: new Date() })
        .onConflictDoUpdate({ target: linkPreviews.url, set: { data, fetchedAt: new Date() } })
        .run();
      return data;
    })
    .finally(() => inFlight.delete(url));
  inFlight.set(url, task);
  return task;
}

/** Получает карточку после отправки сообщения, не задерживая саму отправку. */
export function fetchPreviewLater(url: string, done: (data: LinkPreview | null) => void): void {
  getLinkPreview(url)
    .then(done)
    .catch((error: unknown) => logger.warn({ err: error }, 'Карточка ссылки не сохранена'));
}

/**
 * Картинка карточки через сервер: браузер не обращается к чужому сайту напрямую.
 * Отдаются только адреса, которые сервер сам нашёл в карточках, — это не открытый прокси.
 */
export async function getPreviewImage(
  url: string,
): Promise<{ body: Buffer; contentType: string } | null> {
  const known = db.get<{ found: number }>(
    sql`SELECT 1 AS found FROM link_previews WHERE json_extract(data, '$.image') = ${url} LIMIT 1`,
  );
  if (!known) return null;
  const fetched = await safeGet(url, MAX_IMAGE_BYTES, 'image/*');
  if (!fetched) return null;
  const contentType = fetched.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!IMAGE_TYPES.includes(contentType)) return null;
  return { body: fetched.body, contentType };
}
