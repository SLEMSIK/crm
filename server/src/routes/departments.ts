import { Router } from 'express';
import { asc, count, eq } from 'drizzle-orm';
import {
  SOCKET_EVENTS,
  departmentSchema,
  fullName,
  idSchema,
  type DepartmentDto,
} from '@crm/shared';
import { db } from '../db';
import { departments, users, type DepartmentRow, type UserRow } from '../db/schema';
import { toUserBrief } from '../lib/dto';
import { badRequest, conflict, notFound, parse } from '../lib/errors';
import { requirePermission } from '../middleware/auth';
import { emitToUser, moveUserDepartment } from '../realtime/io';
import { audit, diffChanges } from '../services/audit';

export const departmentsRouter = Router();

const manage = requirePermission('departments.manage');

function listDepartments(id?: string): DepartmentDto[] {
  const members = db
    .select({ departmentId: users.departmentId, value: count() })
    .from(users)
    .groupBy(users.departmentId)
    .all();
  const membersByDepartment = new Map(members.map((row) => [row.departmentId, row.value]));

  const rows = db
    .select({ department: departments, head: users })
    .from(departments)
    .leftJoin(users, eq(departments.headId, users.id))
    .where(id ? eq(departments.id, id) : undefined)
    .orderBy(asc(departments.name))
    .all();

  return rows.map(({ department, head }) => ({
    id: department.id,
    name: department.name,
    headId: department.headId,
    head: head ? toUserBrief(head) : null,
    membersCount: membersByDepartment.get(department.id) ?? 0,
    createdAt: department.createdAt.toISOString(),
  }));
}

function findDepartmentDto(id: string): DepartmentDto {
  const [dto] = listDepartments(id);
  if (!dto) throw notFound('Отдел не найден');
  return dto;
}

function loadDepartment(rawId: unknown): DepartmentRow {
  const id = parse(idSchema, rawId);
  const department = db.select().from(departments).where(eq(departments.id, id)).get();
  if (!department) throw notFound('Отдел не найден');
  return department;
}

function loadHead(headId: string): UserRow {
  const head = db.select().from(users).where(eq(users.id, headId)).get();
  if (!head) throw notFound('Руководитель не найден');
  if (head.role !== 'manager' || head.status !== 'active') {
    throw badRequest('Руководителем отдела может быть только активный менеджер', {
      headId: 'Выберите пользователя с ролью «Менеджер»',
    });
  }
  return head;
}

function assertNameFree(name: string, exceptId?: string): void {
  const all = db.select({ id: departments.id, name: departments.name }).from(departments).all();
  const taken = all.some(
    (row) => row.id !== exceptId && row.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw conflict('Отдел с таким названием уже существует', { name: 'Название уже занято' });
  }
}

/** Руководитель всегда состоит в своём отделе: при назначении переводим его туда. */
function moveHeadIntoDepartment(head: UserRow, departmentId: string): void {
  if (head.departmentId === departmentId) return;
  db.update(users).set({ departmentId }).where(eq(users.id, head.id)).run();
  moveUserDepartment(head.id, head.departmentId, departmentId);
  emitToUser(head.id, SOCKET_EVENTS.userUpdated, { id: head.id });
}

// Список отделов нужен всем — для фильтров и карточек сотрудников.
departmentsRouter.get('/', (_req, res) => {
  res.json(listDepartments());
});

departmentsRouter.post('/', manage, (req, res) => {
  const input = parse(departmentSchema, req.body);
  assertNameFree(input.name);
  const head = input.headId ? loadHead(input.headId) : null;

  const department = db
    .insert(departments)
    .values({ name: input.name, headId: head?.id ?? null })
    .returning()
    .get();
  if (head) moveHeadIntoDepartment(head, department.id);

  audit({
    req,
    action: 'create',
    entityType: 'department',
    entityId: department.id,
    summary: `Создан отдел «${department.name}»`,
    changes: head ? { head: { from: null, to: fullName(head) } } : null,
  });

  res.status(201).json(findDepartmentDto(department.id));
});

departmentsRouter.patch('/:id', manage, (req, res) => {
  const department = loadDepartment(req.params.id);
  const input = parse(departmentSchema.partial(), req.body);

  if (input.name !== undefined) assertNameFree(input.name, department.id);
  const head = input.headId ? loadHead(input.headId) : null;

  const changes = diffChanges(department, input, ['name', 'headId']);
  if (Object.keys(changes).length > 0) {
    db.update(departments).set(input).where(eq(departments.id, department.id)).run();
    if (head) moveHeadIntoDepartment(head, department.id);

    if (changes.headId) {
      const previous = department.headId
        ? db.select().from(users).where(eq(users.id, department.headId)).get()
        : null;
      changes.headId = {
        from: previous ? fullName(previous) : null,
        to: head ? fullName(head) : null,
      };
    }
    audit({
      req,
      action: 'update',
      entityType: 'department',
      entityId: department.id,
      summary: `Изменён отдел «${input.name ?? department.name}»`,
      changes,
    });
  }

  res.json(findDepartmentDto(department.id));
});

departmentsRouter.delete('/:id', manage, (req, res) => {
  const department = loadDepartment(req.params.id);

  const members =
    db.select({ value: count() }).from(users).where(eq(users.departmentId, department.id)).get()
      ?.value ?? 0;
  if (members > 0) {
    throw conflict('Нельзя удалить отдел, в котором есть сотрудники. Сначала переведите их');
  }

  db.delete(departments).where(eq(departments.id, department.id)).run();
  audit({
    req,
    action: 'delete',
    entityType: 'department',
    entityId: department.id,
    summary: `Удалён отдел «${department.name}»`,
  });

  res.status(204).end();
});
