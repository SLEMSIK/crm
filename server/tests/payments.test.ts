import { beforeAll, describe, expect, it } from 'vitest';
import type { PaymentStatus } from '@crm/shared';
import { DENIED, createWorld, uploadPdf, type Actor, type World } from './helpers';

let w: World;

type ActorKey = 'admin' | 'mgr' | 'mgrB' | 'creator' | 'colleague' | 'outsider';

const ACTORS: Record<ActorKey, { label: string; pick: () => Actor; sees: boolean }> = {
  admin: { label: 'администратор', pick: () => w.admin, sees: true },
  mgr: { label: 'руководитель отдела заявки', pick: () => w.mgr, sees: true },
  mgrB: { label: 'руководитель чужого отдела', pick: () => w.mgrB, sees: false },
  creator: { label: 'создатель', pick: () => w.e1, sees: true },
  colleague: { label: 'коллега по отделу', pick: () => w.e2, sees: false },
  outsider: { label: 'сотрудник чужого отдела', pick: () => w.e3, sees: false },
};

const STATUSES: PaymentStatus[] = ['approval', 'rejected', 'payment', 'done'];

/** Разрешённые переходы по ТЗ: статус → кто → куда. Всё остальное запрещено. */
const ALLOWED: Record<PaymentStatus, Partial<Record<ActorKey, PaymentStatus[]>>> = {
  approval: { admin: ['payment', 'rejected'], mgr: ['payment', 'rejected'] },
  rejected: { admin: ['approval'], creator: ['approval'] },
  payment: { admin: ['done', 'approval'] },
  done: { admin: ['payment'] },
};

const move = (actor: Actor, id: string, to: PaymentStatus, comment?: string) =>
  actor.agent.post(`/api/payments/${id}/status`).send({ to, comment });

async function createPayment(creator: Actor, amount = 1000): Promise<string> {
  const res = await creator.agent.post('/api/payments').send({
    counterpartyName: 'ООО Тест',
    amount,
    invoiceFileId: await uploadPdf(creator),
  });
  expect(res.status).toBe(201);
  expect(res.body.status).toBe('approval');
  return res.body.id as string;
}

/** Создаёт заявку сотрудника e1 и доводит её до нужного статуса. */
async function paymentIn(status: PaymentStatus): Promise<string> {
  const id = await createPayment(w.e1);
  if (status === 'rejected') {
    expect((await move(w.mgr, id, 'rejected', 'Нет договора')).status).toBe(200);
  }
  if (status === 'payment' || status === 'done') {
    expect((await move(w.mgr, id, 'payment')).status).toBe(200);
  }
  if (status === 'done') expect((await move(w.admin, id, 'done')).status).toBe(200);
  return id;
}

beforeAll(async () => {
  w = await createWorld();
});

describe('Заявки на оплату: матрица переходов', () => {
  const cases = STATUSES.flatMap((from) =>
    (Object.keys(ACTORS) as ActorKey[]).flatMap((actor) =>
      STATUSES.filter((to) => to !== from).map((to) => ({
        from,
        actor,
        to,
        allowed: ALLOWED[from][actor]?.includes(to) ?? false,
        name: `${from} → ${to}: ${ACTORS[actor].label} — ${
          (ALLOWED[from][actor]?.includes(to) ?? false) ? 'можно' : 'нельзя'
        }`,
      })),
    ),
  );

  it.each(cases)('$name', async ({ from, actor, to, allowed }) => {
    const id = await paymentIn(from);
    const res = await move(ACTORS[actor].pick(), id, to, 'Комментарий к переходу');
    if (allowed) {
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(to);
    } else {
      // Невидимая заявка скрыта за 404, видимая — 403 (или 400 для несуществующего перехода).
      expect(ACTORS[actor].sees ? [400, 403] : DENIED).toContain(res.status);
      const card = await w.admin.agent.get(`/api/payments/${id}`);
      expect(card.body.status).toBe(from);
    }
  });
});

describe('Заявки на оплату: обязательные комментарии', () => {
  it('отклонение без причины — 400', async () => {
    const id = await paymentIn('approval');
    expect((await move(w.mgr, id, 'rejected')).status).toBe(400);
  });

  it('возврат на шаг назад без комментария — 400', async () => {
    const id = await paymentIn('payment');
    expect((await move(w.admin, id, 'approval')).status).toBe(400);
    const done = await paymentIn('done');
    expect((await move(w.admin, done, 'payment')).status).toBe(400);
  });
});

describe('Заявки на оплату: видимость и правка', () => {
  let id: string;
  let foreignId: string;

  beforeAll(async () => {
    id = await createPayment(w.e1, 1200);
    foreignId = await createPayment(w.e3, 50);
  });

  const listIds = async (actor: Actor): Promise<string[]> => {
    const res = await actor.agent.get('/api/payments?limit=100');
    expect(res.status).toBe(200);
    return (res.body.items as { id: string }[]).map((item) => item.id);
  };

  it.each((Object.keys(ACTORS) as ActorKey[]).map((key) => ({ key, ...ACTORS[key] })))(
    '$label: карточка, список, история, обсуждение',
    async ({ pick, sees }) => {
      const actor = pick();
      const card = await actor.agent.get(`/api/payments/${id}`);
      const history = await actor.agent.get(`/api/payments/${id}/history`);
      const comments = await actor.agent.get(`/api/payments/${id}/comments`);
      const ids = await listIds(actor);
      if (sees) {
        expect([card.status, history.status, comments.status]).toEqual([200, 200, 200]);
        expect(ids).toContain(id);
      } else {
        for (const res of [card, history, comments]) expect(DENIED).toContain(res.status);
        expect(ids).not.toContain(id);
      }
    },
  );

  it('руководитель не видит заявки чужого отдела, администратор видит все', async () => {
    expect(await listIds(w.mgr)).not.toContain(foreignId);
    expect(DENIED).toContain((await w.mgr.agent.get(`/api/payments/${foreignId}`)).status);
    expect(await listIds(w.admin)).toEqual(expect.arrayContaining([id, foreignId]));
  });

  it('без входа — 401', async () => {
    expect((await w.anonymous.get('/api/payments')).status).toBe(401);
    expect((await w.anonymous.get(`/api/payments/${id}`)).status).toBe(401);
  });

  it('посторонние не правят, не комментируют и не удаляют заявку', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB]) {
      expect(DENIED).toContain(
        (await actor.agent.patch(`/api/payments/${id}`).send({ amount: 1 })).status,
      );
      expect(DENIED).toContain(
        (
          await actor.agent
            .post(`/api/payments/${id}/comments`)
            .send({ body: { json: {}, html: '<p>x</p>' } })
        ).status,
      );
      expect(DENIED).toContain((await actor.agent.delete(`/api/payments/${id}`)).status);
    }
  });

  it('создатель правит заявку на утверждении, но не после него', async () => {
    const edited = await w.e1.agent.patch(`/api/payments/${id}`).send({ amount: 2400 });
    expect(edited.status).toBe(200);
    expect((await move(w.mgr, id, 'payment')).status).toBe(200);
    expect((await w.e1.agent.patch(`/api/payments/${id}`).send({ amount: 1 })).status).toBe(403);
    expect((await w.e1.agent.delete(`/api/payments/${id}`)).status).toBe(403);
  });

  it('руководитель правит заявку отдела, но не удаляет; администратор удаляет', async () => {
    const edited = await w.mgr.agent.patch(`/api/payments/${id}`).send({ comment: 'Уточнено' });
    expect(edited.status).toBe(200);
    expect((await w.mgr.agent.delete(`/api/payments/${id}`)).status).toBe(403);
    expect((await w.admin.agent.delete(`/api/payments/${id}`)).status).toBeLessThan(300);
    expect((await w.admin.agent.get(`/api/payments/${id}`)).status).toBe(404);
  });

  it('создатель удаляет свою заявку, пока она на утверждении', async () => {
    const own = await createPayment(w.e1);
    expect((await w.e1.agent.delete(`/api/payments/${own}`)).status).toBeLessThan(300);
  });

  it('чужой файл нельзя подставить как скан счёта', async () => {
    const res = await w.e2.agent.post('/api/payments').send({
      counterpartyName: 'ООО Тест',
      amount: 1,
      invoiceFileId: await uploadPdf(w.e1),
    });
    expect([400, 403, 404]).toContain(res.status);
  });

  it('закрывающие документы добавляет создатель или руководитель, но не коллега', async () => {
    const pid = await paymentIn('done');
    const denied = await w.e2.agent
      .post(`/api/payments/${pid}/closing-docs`)
      .send({ fileId: await uploadPdf(w.e2, 'акт.pdf'), docType: 'act' });
    expect(DENIED).toContain(denied.status);
    const added = await w.e1.agent
      .post(`/api/payments/${pid}/closing-docs`)
      .send({ fileId: await uploadPdf(w.e1, 'акт.pdf'), docType: 'act' });
    expect(added.status).toBe(201);
  });
});

describe('Контрагенты: архив и удаление', () => {
  it('сотрудник не архивирует, руководитель не удаляет', async () => {
    const created = await w.e1.agent
      .post('/api/counterparties')
      .send({ name: 'ООО Ромашка', type: 'legal', inn: '7707083893' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(
      (await w.e1.agent.post(`/api/counterparties/${id}/archive`).send({ archived: true })).status,
    ).toBe(403);
    expect((await w.mgr.agent.delete(`/api/counterparties/${id}`)).status).toBe(403);
  });
});
