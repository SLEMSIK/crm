import { sql, type SQL } from 'drizzle-orm';
import { type ChatSearchQuery, type ChatType, type MessageSearchHit } from '@crm/shared';
import { db } from '../../db';
import { messages, type MessageRow, type UserRow } from '../../db/schema';
import { logger } from '../../lib/logger';
import { stemText, tokenize } from '../../lib/stem';
import { chatTitleFor, findChat, requireMember } from './access';
import { buildMessages } from './messages';

const SNIPPET_RADIUS = 60;

/** Добавляет текст сообщения в полнотекстовый индекс (основы слов). */
export function indexMessage(seq: number, text: string): void {
  try {
    db.run(sql`INSERT INTO messages_fts(rowid, body) VALUES (${seq}, ${stemText(text)})`);
  } catch (error) {
    // Сбой поискового индекса не должен мешать доставке сообщения.
    logger.error({ err: error, seq }, 'Не удалось добавить сообщение в поисковый индекс');
  }
}

export function unindexMessage(seq: number): void {
  db.run(sql`DELETE FROM messages_fts WHERE rowid = ${seq}`);
}

/** Запрос FTS5: все слова обязательны, последнее — по началу слова. */
function ftsQuery(search: string): { match: string; stems: string[] } | null {
  const stems = [...new Set(tokenize(search).map((token) => token.stem))].filter(
    (stem) => stem.length > 0,
  );
  if (stems.length === 0) return null;
  return { match: stems.map((stem) => `"${stem.replace(/"/g, '')}"*`).join(' '), stems };
}

/** Фрагмент текста вокруг первого совпадения и диапазоны совпавших слов в нём. */
function snippetOf(text: string, stems: string[]): Pick<MessageSearchHit, 'snippet' | 'ranges'> {
  const hits = tokenize(text).filter((token) => stems.some((stem) => token.stem.startsWith(stem)));
  const first = hits[0];
  if (!first) return { snippet: text.slice(0, SNIPPET_RADIUS * 2), ranges: [] };
  const from = Math.max(0, first.start - SNIPPET_RADIUS);
  const to = Math.min(text.length, first.end + SNIPPET_RADIUS);
  const prefix = from > 0 ? '…' : '';
  const snippet = `${prefix}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
  const shift = prefix.length - from;
  const ranges = hits
    .filter((token) => token.start >= from && token.end <= to)
    .map((token): [number, number] => [token.start + shift, token.end + shift]);
  return { snippet, ranges };
}

function toHits(rows: MessageRow[], user: UserRow, stems: string[]): MessageSearchHit[] {
  const titles = new Map<string, { title: string; type: ChatType }>();
  return buildMessages(rows, user.id).map((message) => {
    let chat = titles.get(message.chatId);
    if (!chat) {
      const row = findChat(message.chatId);
      chat = { title: row ? chatTitleFor(row, user.id) : '', type: row?.type ?? 'group' };
      titles.set(message.chatId, chat);
    }
    return {
      message,
      chatId: message.chatId,
      chatTitle: chat.title,
      chatType: chat.type,
      ...snippetOf(message.text, stems),
    };
  });
}

const SELECT_MESSAGE = sql`g.seq AS seq`;

function loadBySeq(seqs: number[]): MessageRow[] {
  if (seqs.length === 0) return [];
  const rows = db
    .select()
    .from(messages)
    .where(sql`${messages.seq} IN (${sql.join(seqs, sql`, `)})`)
    .all();
  const order = new Map(seqs.map((seq, index) => [seq, index]));
  return rows.sort((a, b) => (order.get(a.seq) ?? 0) - (order.get(b.seq) ?? 0));
}

/** Сообщения из всех чатов пользователя. */
export function searchAllMessages(user: UserRow, search: string, limit = 30): MessageSearchHit[] {
  const query = ftsQuery(search);
  if (!query) return [];
  const seqs = db
    .all<{ seq: number }>(
      sql`SELECT ${SELECT_MESSAGE} FROM messages_fts f
          JOIN messages g ON g.seq = f.rowid
          JOIN chat_members m ON m.chat_id = g.chat_id AND m.user_id = ${user.id}
          WHERE messages_fts MATCH ${query.match} AND g.deleted_at IS NULL
          ORDER BY g.seq DESC LIMIT ${limit}`,
    )
    .map((row) => row.seq);
  return toHits(loadBySeq(seqs), user, query.stems);
}

/** Поиск внутри чата: текст и фильтры по автору, периоду и типу вложений. */
export function searchChatMessages(
  user: UserRow,
  chatId: string,
  input: ChatSearchQuery,
): MessageSearchHit[] {
  requireMember(user, chatId);
  const query = input.q ? ftsQuery(input.q) : null;
  if (input.q && !query) return [];

  const conditions: SQL[] = [sql`g.chat_id = ${chatId}`, sql`g.deleted_at IS NULL`];
  if (input.authorId) conditions.push(sql`g.author_id = ${input.authorId}`);
  if (input.from) conditions.push(sql`g.created_at >= ${new Date(input.from).getTime()}`);
  if (input.to) conditions.push(sql`g.created_at <= ${new Date(input.to).getTime()}`);
  if (input.type === 'links') conditions.push(sql`g.has_links = 1`);
  if (input.type === 'voice') conditions.push(sql`g.kind = 'voice'`);
  if (input.type === 'files') {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM message_files mf
                  WHERE mf.message_id = g.id AND mf.kind IN ('media', 'file'))`,
    );
  }
  if (!query && conditions.length === 2) return [];
  const where = sql.join(conditions, sql` AND `);

  const rows = query
    ? db.all<{ seq: number }>(
        sql`SELECT ${SELECT_MESSAGE} FROM messages_fts f JOIN messages g ON g.seq = f.rowid
            WHERE messages_fts MATCH ${query.match} AND ${where}
            ORDER BY g.seq DESC LIMIT ${input.limit}`,
      )
    : db.all<{ seq: number }>(
        sql`SELECT ${SELECT_MESSAGE} FROM messages g
            WHERE g.kind <> 'system' AND ${where} ORDER BY g.seq DESC LIMIT ${input.limit}`,
      );
  return toHits(loadBySeq(rows.map((row) => row.seq)), user, query?.stems ?? []);
}
