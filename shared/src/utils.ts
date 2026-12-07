import type { UserBrief } from './types';

type NameParts = Pick<UserBrief, 'lastName' | 'firstName' | 'middleName' | 'email'>;

/** «Иванов Иван Иванович»; если ФИО не заполнено — email. */
export function fullName(user: NameParts): string {
  const name = [user.lastName, user.firstName, user.middleName].filter(Boolean).join(' ');
  return name || user.email;
}

/** «Иванов И. И.»; если ФИО не заполнено — email. */
export function shortName(user: NameParts): string {
  if (!user.lastName && !user.firstName) return user.email;
  const initials = [user.firstName, user.middleName]
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}.`)
    .join(' ');
  return [user.lastName, initials].filter(Boolean).join(' ');
}

/** Инициалы для аватара по умолчанию. */
export function initials(user: NameParts): string {
  const letters = [user.lastName, user.firstName]
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
  return letters || user.email.charAt(0).toUpperCase();
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index === -1 ? '' : name.slice(index + 1).toLowerCase();
}

/** Оценка надёжности пароля: 0 (пусто) … 4 (надёжный). */
export function passwordStrength(password: string): 0 | 1 | 2 | 3 | 4 {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-zа-яё]/.test(password) && /[A-ZА-ЯЁ]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^\p{L}\d]/u.test(password)) score += 1;
  return Math.max(1, Math.min(4, score)) as 1 | 2 | 3 | 4;
}
