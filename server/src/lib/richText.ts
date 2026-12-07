import sanitizeHtml from 'sanitize-html';
import type { RichTextInput } from '@crm/shared';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FILE_SRC = new RegExp(`^/api/files/(${UUID})/preview$`, 'i');
const FILE_SRC_GLOBAL = new RegExp(`/api/files/(${UUID})/preview`, 'gi');
const MENTION_TAG = /<span\b[^>]*data-type="mention"[^>]*>/gi;
const DATA_ID = new RegExp(`data-id="(${UUID})"`, 'i');
const SAFE_HREF = /^(https?:|mailto:|tel:)/i;
const MAX_DEPTH = 40;

export interface CleanRichText {
  json: unknown;
  html: string;
  /** Текст без разметки — для поиска и уведомлений. */
  text: string;
  /** id упомянутых пользователей. */
  mentionIds: string[];
  /** id файлов-картинок, встроенных в текст. */
  fileIds: string[];
}

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    's',
    'del',
    'u',
    'a',
    'ul',
    'ol',
    'li',
    'pre',
    'code',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'hr',
    'span',
    'div',
    'details',
    'summary',
    'img',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    code: ['class'],
    span: ['data-type', 'data-id', 'data-label'],
    div: ['data-type'],
    details: ['data-type', 'open'],
    img: ['src', 'alt'],
    ol: ['start'],
  },
  allowedClasses: { code: ['language-*'] },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowProtocolRelative: false,
  transformTags: {
    a: (_tagName, attribs) => ({
      tagName: 'a',
      attribs: { href: attribs.href ?? '', target: '_blank', rel: 'noopener noreferrer nofollow' },
    }),
  },
  // Картинки — только файлы из нашего защищённого хранилища.
  exclusiveFilter: (frame) => frame.tag === 'img' && !FILE_SRC.test(frame.attribs.src ?? ''),
};

type JsonNode = Record<string, unknown>;

const isObject = (value: unknown): value is JsonNode =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Чистит документ Tiptap: по нему клиент рисует текст в режиме просмотра,
 * поэтому внешние картинки и опасные ссылки вырезаются и здесь.
 */
function sanitizeDoc(node: unknown, depth = 0): JsonNode | null {
  if (!isObject(node) || depth > MAX_DEPTH) return null;
  const attrs = isObject(node.attrs) ? node.attrs : undefined;

  if (node.type === 'image' && !(typeof attrs?.src === 'string' && FILE_SRC.test(attrs.src))) {
    return null;
  }

  const result: JsonNode = { ...node };
  if (Array.isArray(node.marks)) {
    result.marks = node.marks.filter((mark) => {
      if (!isObject(mark)) return false;
      if (mark.type !== 'link') return true;
      const href = isObject(mark.attrs) ? mark.attrs.href : undefined;
      return typeof href === 'string' && SAFE_HREF.test(href);
    });
  }
  if (Array.isArray(node.content)) {
    result.content = node.content
      .map((child) => sanitizeDoc(child, depth + 1))
      .filter((child): child is JsonNode => child !== null);
  }
  return result;
}

function toPlainText(html: string): string {
  const spaced = html.replace(
    /<(br|\/p|\/li|\/div|\/h[1-4]|\/blockquote|\/pre|\/summary)\b[^>]*>/gi,
    ' ',
  );
  return sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

const unique = (values: string[]) => [...new Set(values.map((value) => value.toLowerCase()))];

/** Санитизирует текст из редактора. Пустой текст (без слов и картинок) → null. */
export function cleanRichText(input: RichTextInput | null | undefined): CleanRichText | null {
  if (!input) return null;

  const html = sanitizeHtml(input.html, SANITIZE_OPTIONS);
  const text = toPlainText(html);
  const fileIds = unique([...html.matchAll(FILE_SRC_GLOBAL)].map((match) => match[1] ?? ''));
  if (!text && fileIds.length === 0) return null;

  const mentionIds = unique(
    [...html.matchAll(MENTION_TAG)]
      .map((match) => DATA_ID.exec(match[0])?.[1] ?? '')
      .filter(Boolean),
  );

  return { json: sanitizeDoc(input.json), html, text, mentionIds, fileIds };
}

/** Документ Tiptap из одной строки текста (системные комментарии). */
export function plainTextDoc(text: string): RichTextInput {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return {
    json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
    html: `<p>${escaped}</p>`,
  };
}

/** Короткий фрагмент текста для уведомлений. */
export function excerpt(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
