import { Router } from 'express';
import { and, asc, count, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { employeeListQuerySchema, idSchema, type EmployeeDto, type Paginated } from '@crm/shared';
import { db } from '../db';
import { users } from '../db/schema';
import { likePattern, selectUsers, toEmployeeDto } from '../lib/dto';
import { notFound, parse } from '../lib/errors';

/** Справочник активных сотрудников: страница «Сотрудники» и компонент UserSelect. */
export const employeesRouter = Router();

employeesRouter.get('/', (req, res) => {
  const query = parse(employeeListQuerySchema, req.query);

  const conditions: SQL[] = [eq(users.status, 'active')];
  if (query.search) {
    conditions.push(sql`${users.searchText} LIKE ${likePattern(query.search)} ESCAPE '\\'`);
  }
  if (query.departmentId === 'none') conditions.push(isNull(users.departmentId));
  else if (query.departmentId) conditions.push(eq(users.departmentId, query.departmentId));
  if (query.role) conditions.push(eq(users.role, query.role));
  if (query.ids) conditions.push(inArray(users.id, query.ids));
  const where = and(...conditions);

  const total = db.select({ value: count() }).from(users).where(where).get()?.value ?? 0;
  const rows = selectUsers()
    .where(where)
    .orderBy(asc(users.lastName), asc(users.firstName), asc(users.email))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();

  const body: Paginated<EmployeeDto> = {
    items: rows.map(toEmployeeDto),
    total,
    page: query.page,
    limit: query.limit,
  };
  res.json(body);
});

employeesRouter.get('/:id', (req, res) => {
  const id = parse(idSchema, req.params.id);
  const user = selectUsers()
    .where(and(eq(users.id, id), eq(users.status, 'active')))
    .get();
  if (!user) throw notFound('Сотрудник не найден');
  res.json(toEmployeeDto(user));
});
