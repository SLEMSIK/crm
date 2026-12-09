import type { EntityPreview } from '@crm/shared';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ENTITY_LINKS: { type: EntityPreview['type']; pattern: RegExp }[] = [
  { type: 'task', pattern: new RegExp(`^/tasks/(${UUID})`, 'i') },
  { type: 'payment', pattern: new RegExp(`^/payments/?\\?(?:.*&)?request=(${UUID})`, 'i') },
  { type: 'counterparty', pattern: new RegExp(`^/counterparties/(${UUID})`, 'i') },
];

export interface EntityLink {
  type: EntityPreview['type'];
  id: string;
  /** Путь внутри приложения. */
  to: string;
}

/** Ссылки на задачи, заявки и контрагентов этой системы в тексте сообщения (не больше трёх). */
export function entityLinksOf(html: string): EntityLink[] {
  const found: EntityLink[] = [];
  for (const match of html.matchAll(/href="([^"]+)"/g)) {
    let url: URL;
    try {
      url = new URL((match[1] ?? '').replace(/&amp;/g, '&'), window.location.origin);
    } catch {
      continue;
    }
    if (url.origin !== window.location.origin) continue;
    const to = `${url.pathname}${url.search}`;
    for (const { type, pattern } of ENTITY_LINKS) {
      const id = pattern.exec(to)?.[1];
      if (id && !found.some((item) => item.id === id)) found.push({ type, id, to });
    }
    if (found.length >= 3) break;
  }
  return found;
}
