/**
 * Тестовые данные для проверки производительности: 5 отделов, 50 пользователей,
 * 500 контрагентов, 10 000 задач, 2 000 заявок на оплату.
 *
 * Запускается только с флагом и только на отдельной базе:
 *   npm run seed:load -w server -- --confirm
 * В production дополнительно нужен флаг --force. Данные добавляются поверх
 * существующих; все созданные записи помечены префиксом «[тест]».
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Currency, PaymentStatus, Role, TaskPriority, TaskStatus } from '@crm/shared';
import { env } from '../config/env';
import { closeDatabase, db, runMigrations, sqlite } from '../db';
import {
  counterparties,
  departments,
  paymentRequests,
  paymentStatusHistory,
  taskMembers,
  tasks,
  timeEntries,
  users,
} from '../db/schema';
import { hashPassword, randomToken } from '../lib/crypto';

const COUNTS = { departments: 5, users: 50, counterparties: 500, tasks: 10_000, payments: 2_000 };
const DAY = 24 * 60 * 60_000;
const PREFIX = '[тест]';

const args = new Set(process.argv.slice(2));
const out = (line: string) => process.stdout.write(`${line}\n`);

if (!args.has('--confirm')) {
  out('Скрипт создаёт тысячи тестовых записей. Запустите его с флагом --confirm.');
  process.exit(1);
}
if (env.isProduction && !args.has('--force')) {
  out('Режим production: тестовые данные не создаются. Если это намеренно — добавьте --force.');
  process.exit(1);
}

/** Детерминированный генератор: повторный запуск даёт те же данные. */
let state = 20_260_107;
const random = () => {
  state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
  return state / 4_294_967_296;
};
const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
const pick = <T>(items: readonly T[]): T => {
  const item = items[int(0, items.length - 1)];
  if (item === undefined) throw new Error('Пустой список');
  return item;
};

const LAST_NAMES = ['Смирнов', 'Кузнецов', 'Попов', 'Васильев', 'Соколов', 'Михайлов', 'Новиков'];
const FIRST_NAMES = ['Алексей', 'Дмитрий', 'Сергей', 'Андрей', 'Максим', 'Олег', 'Павел'];
const DEPARTMENT_NAMES = ['Продажи', 'Закупки', 'Склад', 'Бухгалтерия', 'Маркетинг'];
const TASK_VERBS = ['Подготовить', 'Проверить', 'Согласовать', 'Обновить', 'Отправить', 'Сверить'];
const TASK_OBJECTS = ['отчёт', 'договор', 'прайс-лист', 'заказ', 'счёт', 'остатки', 'презентацию'];
const COMPANY_KINDS = ['ООО', 'АО', 'ИП'];
const COMPANY_NAMES = ['Вектор', 'Альянс', 'Горизонт', 'Партнёр', 'Сфера', 'Импульс', 'Регион'];

const PRIORITIES: readonly TaskPriority[] = [
  'low',
  'normal',
  'normal',
  'normal',
  'high',
  'critical',
];
const TASK_STATUS_MIX: readonly TaskStatus[] = [
  'new',
  'in_progress',
  'in_progress',
  'review',
  'done',
  'done',
  'done',
  'done',
];
const PAYMENT_STATUS_MIX: readonly PaymentStatus[] = [
  'approval',
  'payment',
  'done',
  'done',
  'done',
  'rejected',
];
const CURRENCY_MIX: readonly Currency[] = ['RUB', 'RUB', 'RUB', 'RUB', 'USD', 'EUR'];

/** Вставка порциями: у SQLite ограничено число параметров в одном запросе. */
function insertChunks<T>(rows: T[], size: number, insert: (chunk: T[]) => void): void {
  for (let index = 0; index < rows.length; index += size) insert(rows.slice(index, index + size));
}

runMigrations();

const now = Date.now();
const password = randomToken(12);
const passwordHash = await hashPassword(password);
const stamp = now.toString(36);

const departmentRows = Array.from({ length: COUNTS.departments }, (_, index) => ({
  id: randomUUID(),
  name: `${PREFIX} ${DEPARTMENT_NAMES[index % DEPARTMENT_NAMES.length] ?? 'Отдел'} ${stamp}`,
  headId: null as string | null,
}));

const userRows = Array.from({ length: COUNTS.users }, (_, index) => {
  const department = departmentRows[index % departmentRows.length];
  if (!department) throw new Error('Нет отделов');
  // Первые пять — руководители отделов, каждый десятый из остальных — склад.
  const role: Role =
    index < COUNTS.departments ? 'manager' : index % 10 === 9 ? 'warehouse' : 'employee';
  const lastName = pick(LAST_NAMES);
  const firstName = pick(FIRST_NAMES);
  const email = `load-${stamp}-${index + 1}@example.com`;
  const row = {
    id: randomUUID(),
    email,
    passwordHash,
    lastName,
    firstName,
    role,
    departmentId: department.id,
    position: role === 'manager' ? 'Руководитель отдела' : 'Специалист',
    searchText: `${lastName} ${firstName} ${email}`.toLowerCase(),
  };
  if (role === 'manager') department.headId = row.id;
  return row;
});

const counterpartyRows = Array.from({ length: COUNTS.counterparties }, (_, index) => {
  const name = `${PREFIX} ${pick(COMPANY_KINDS)} «${pick(COMPANY_NAMES)}-${index + 1}»`;
  return { id: randomUUID(), name, searchText: name.toLowerCase(), createdById: userRows[0]?.id };
});

const taskRows: (typeof tasks.$inferInsert)[] = [];
const memberRows: (typeof taskMembers.$inferInsert)[] = [];
const timeRows: (typeof timeEntries.$inferInsert)[] = [];

for (let index = 0; index < COUNTS.tasks; index += 1) {
  const creator = pick(userRows);
  const assignee = pick(userRows);
  const status = pick(TASK_STATUS_MIX);
  const created = now - int(0, 365) * DAY - int(0, DAY - 1);
  const deadline = random() < 0.85 ? created + int(1, 30) * DAY : null;
  const completed =
    status === 'done' ? Math.min(now, created + int(1, 35) * DAY - int(0, DAY / 2)) : null;
  const title = `${PREFIX} ${pick(TASK_VERBS)} ${pick(TASK_OBJECTS)} №${index + 1}`;
  const id = randomUUID();

  taskRows.push({
    id,
    title,
    searchText: title.toLowerCase(),
    creatorId: creator.id,
    deadline: deadline === null ? null : new Date(deadline),
    priority: pick(PRIORITIES),
    status,
    departmentId: creator.departmentId,
    createdAt: new Date(created),
    updatedAt: new Date(completed ?? created),
    completedAt: completed === null ? null : new Date(completed),
  });
  memberRows.push({ taskId: id, userId: assignee.id, role: 'assignee' });
  if (random() < 0.3) {
    const observer = pick(userRows);
    if (observer.id !== assignee.id)
      memberRows.push({ taskId: id, userId: observer.id, role: 'observer' });
  }
  if (status !== 'new' && random() < 0.6) {
    const minutes = int(10, 240);
    const start = created + int(0, DAY);
    timeRows.push({
      taskId: id,
      userId: assignee.id,
      start: new Date(start),
      end: new Date(start + minutes * 60_000),
      minutes,
      manual: true,
      createdAt: new Date(start),
    });
  }
}

const lastSeq = db
  .select({ value: sql<number>`COALESCE(MAX(${paymentRequests.seq}), 0)` })
  .from(paymentRequests)
  .get();
const firstSeq = (lastSeq?.value ?? 0) + 1;

const paymentRows: (typeof paymentRequests.$inferInsert)[] = [];
const historyRows: (typeof paymentStatusHistory.$inferInsert)[] = [];

for (let index = 0; index < COUNTS.payments; index += 1) {
  const author = pick(userRows);
  const counterparty = pick(counterpartyRows);
  const status = pick(PAYMENT_STATUS_MIX);
  const created = now - int(0, 365) * DAY - int(0, DAY - 1);
  const moved = status === 'approval' ? null : Math.min(now, created + int(1, 10) * DAY);
  const amount = int(1_000, 500_000) * 100;
  const seq = firstSeq + index;
  const id = randomUUID();
  const number = `СЧ-${String(seq).padStart(6, '0')}`;

  paymentRows.push({
    id,
    seq,
    createdById: author.id,
    counterpartyId: counterparty.id,
    counterpartyName: counterparty.name,
    payBefore: new Date(created + int(3, 20) * DAY),
    amount,
    currency: pick(CURRENCY_MIX),
    total: amount,
    comment: `${PREFIX} оплата по счёту`,
    searchText: `${number} ${counterparty.name}`.toLowerCase(),
    status,
    lastMovedById: moved === null ? null : author.id,
    lastMovedAt: moved === null ? null : new Date(moved),
    departmentId: author.departmentId,
    createdAt: new Date(created),
    updatedAt: new Date(moved ?? created),
  });
  historyRows.push({
    paymentId: id,
    from: null,
    to: 'approval',
    byId: author.id,
    at: new Date(created),
  });
  if (moved !== null) {
    historyRows.push({
      paymentId: id,
      from: 'approval',
      to: status,
      byId: author.id,
      at: new Date(moved),
    });
  }
}

const started = Date.now();
sqlite.transaction(() => {
  insertChunks(departmentRows, 100, (chunk) => db.insert(departments).values(chunk).run());
  insertChunks(userRows, 100, (chunk) => db.insert(users).values(chunk).run());
  for (const department of departmentRows) {
    db.update(departments)
      .set({ headId: department.headId })
      .where(sql`${departments.id} = ${department.id}`)
      .run();
  }
  insertChunks(counterpartyRows, 200, (chunk) => db.insert(counterparties).values(chunk).run());
  insertChunks(taskRows, 500, (chunk) => db.insert(tasks).values(chunk).run());
  insertChunks(memberRows, 2_000, (chunk) => db.insert(taskMembers).values(chunk).run());
  insertChunks(timeRows, 1_000, (chunk) => db.insert(timeEntries).values(chunk).run());
  insertChunks(paymentRows, 500, (chunk) => db.insert(paymentRequests).values(chunk).run());
  insertChunks(historyRows, 1_000, (chunk) => db.insert(paymentStatusHistory).values(chunk).run());
})();
sqlite.exec('ANALYZE');
closeDatabase();

out(
  `Готово за ${Date.now() - started} мс: отделов ${departmentRows.length}, пользователей ${userRows.length}, ` +
    `контрагентов ${counterpartyRows.length}, задач ${taskRows.length}, заявок ${paymentRows.length}.`,
);
out(`Вход тестовых пользователей: ${userRows[0]?.email ?? ''} … пароль: ${password}`);
