import { CHAT_IMAGE_MIMES, fullName, type ChatDto, type MessageDto } from '@crm/shared';
import { toMoscow } from '@/lib/dates';

const pad = (value: number) => String(value).padStart(2, '0');
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

const dayNumber = (date: Date): number => {
  const clock = toMoscow(date);
  return Math.floor(Date.UTC(clock.year, clock.month, clock.day) / 86_400_000);
};

/** ЧЧ:ММ по Москве. */
export function timeOf(value: string): string {
  const clock = toMoscow(new Date(value));
  return `${pad(clock.hours)}:${pad(clock.minutes)}`;
}

export const sameDay = (a: string, b: string): boolean =>
  dayNumber(new Date(a)) === dayNumber(new Date(b));

/** Время в списке чатов: сегодня — часы, на этой неделе — день недели, раньше — дата. */
export function listTime(value: string): string {
  const date = new Date(value);
  const diff = dayNumber(new Date()) - dayNumber(date);
  if (diff <= 0) return timeOf(value);
  if (diff === 1) return 'вчера';
  const clock = toMoscow(date);
  if (diff < 7)
    return WEEKDAYS[new Date(Date.UTC(clock.year, clock.month, clock.day)).getUTCDay()] ?? '';
  return `${pad(clock.day)}.${pad(clock.month + 1)}.${String(clock.year).slice(2)}`;
}

/** Разделитель дней в ленте: «Сегодня», «Вчера», «12 марта», «12 марта 2025». */
export function dayLabel(value: string): string {
  const date = new Date(value);
  const diff = dayNumber(new Date()) - dayNumber(date);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  const clock = toMoscow(date);
  const sameYear = clock.year === toMoscow(new Date()).year;
  return `${clock.day} ${MONTHS[clock.month] ?? ''}${sameYear ? '' : ` ${clock.year}`}`;
}

/** «в сети», «был(а) в 14:05», «был(а) вчера в 9:30», «был(а) 12.03.2026». */
export function lastSeenLabel(online: boolean, lastSeenAt: string | null): string {
  if (online) return 'в сети';
  if (!lastSeenAt) return 'не в сети';
  const date = new Date(lastSeenAt);
  const diff = dayNumber(new Date()) - dayNumber(date);
  if (diff <= 0) return `был(а) в ${timeOf(lastSeenAt)}`;
  if (diff === 1) return `был(а) вчера в ${timeOf(lastSeenAt)}`;
  const clock = toMoscow(date);
  return `был(а) ${pad(clock.day)}.${pad(clock.month + 1)}.${clock.year}`;
}

export function plural(count: number, forms: [string, string, string]): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

export const membersLabel = (count: number, channel = false): string =>
  channel
    ? `${count} ${plural(count, ['подписчик', 'подписчика', 'подписчиков'])}`
    : `${count} ${plural(count, ['участник', 'участника', 'участников'])}`;

/** Короткий текст сообщения для списка чатов, ответа и уведомления. */
export function messagePreviewText(message: MessageDto): string {
  if (message.deleted) return 'Сообщение удалено';
  if (message.kind === 'voice') return 'Голосовое сообщение';
  if (message.text)
    return message.text.length > 140 ? `${message.text.slice(0, 140)}…` : message.text;
  const files = message.attachments;
  if (files.length === 0) return '';
  if (files.every((file) => CHAT_IMAGE_MIMES.includes(file.mime))) {
    return files.length === 1 ? 'Фото' : `${files.length} фото`;
  }
  if (files.length === 1) return `Файл: ${files[0]?.originalName ?? ''}`;
  return `${files.length} ${plural(files.length, ['файл', 'файла', 'файлов'])}`;
}

/** «Анна печатает…», «Анна и Олег печатают…», «3 человека печатают…». */
export function typingLabel(users: { name: string }[]): string {
  const first = (name: string) => name.split(' ')[0] ?? name;
  if (users.length === 0) return '';
  if (users.length === 1) return `${first(users[0]?.name ?? '')} печатает…`;
  if (users.length === 2) {
    return `${first(users[0]?.name ?? '')} и ${first(users[1]?.name ?? '')} печатают…`;
  }
  return `${users.length} ${plural(users.length, ['человек', 'человека', 'человек'])} печатают…`;
}

/** Длительность голосового: 0:07, 1:25. */
export function durationLabel(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
}

/** Заголовок чата и подпись под ним в шапке — без статуса «в сети». */
export function chatSubtitle(chat: ChatDto): string {
  if (chat.isSelf) return 'Заметки и файлы для себя';
  if (chat.type === 'direct') return chat.peer ? chat.peer.position || fullName(chat.peer) : '';
  const members = membersLabel(chat.membersCount, chat.type === 'channel');
  return chat.type === 'project' ? `Проект · ${members}` : members;
}
