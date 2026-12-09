import { beforeAll, describe, expect, it } from 'vitest';
import { DENIED, PNG, createWorld, uploadFile, uploadPdf, type Actor, type World } from './helpers';

let w: World;
/** Вложение задачи руководителя отдела А с исполнителем e1. */
let taskFile: string;
/** Скан счёта заявки сотрудника e1. */
let invoiceFile: string;
/** Файл, загруженный e1 и ещё ни к чему не прикреплённый. */
let looseFile: string;

const download = (actor: Actor, id: string) => actor.agent.get(`/api/files/${id}/download`);
const preview = (actor: Actor, id: string) => actor.agent.get(`/api/files/${id}/preview`);

beforeAll(async () => {
  w = await createWorld();
  taskFile = await uploadPdf(w.mgr, 'приложение.pdf');
  const task = await w.mgr.agent
    .post('/api/tasks')
    .send({ title: 'Задача с файлом', assigneeIds: [w.e1.id], attachmentIds: [taskFile] });
  expect(task.status).toBe(201);

  invoiceFile = await uploadPdf(w.e1);
  const payment = await w.e1.agent
    .post('/api/payments')
    .send({ counterpartyName: 'ООО Тест', amount: 100, invoiceFileId: invoiceFile });
  expect(payment.status).toBe(201);

  looseFile = await uploadPdf(w.e1, 'черновик.pdf');
});

describe('Файлы: доступ по прямой ссылке', () => {
  it('без входа файл не отдаётся', async () => {
    for (const id of [taskFile, invoiceFile, looseFile]) {
      expect((await w.anonymous.get(`/api/files/${id}/download`)).status).toBe(401);
      expect((await w.anonymous.get(`/api/files/${id}/preview`)).status).toBe(401);
    }
  });

  it('вложение задачи скачивают её участники и администратор', async () => {
    for (const actor of [w.mgr, w.e1, w.admin]) {
      const res = await download(actor, taskFile);
      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/attachment/);
    }
    expect((await preview(w.e1, taskFile)).status).toBe(200);
  });

  it('вложение чужой задачи недоступно по прямой ссылке', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB, w.wh]) {
      expect(DENIED).toContain((await download(actor, taskFile)).status);
      expect(DENIED).toContain((await preview(actor, taskFile)).status);
    }
  });

  it('скан счёта видят создатель, руководитель отдела и администратор', async () => {
    for (const actor of [w.e1, w.mgr, w.admin]) {
      expect((await download(actor, invoiceFile)).status).toBe(200);
    }
  });

  it('скан чужой заявки недоступен по прямой ссылке', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB, w.wh]) {
      expect(DENIED).toContain((await download(actor, invoiceFile)).status);
      expect(DENIED).toContain((await preview(actor, invoiceFile)).status);
    }
  });

  it('неприкреплённый файл доступен только загрузившему', async () => {
    expect((await download(w.e1, looseFile)).status).toBe(200);
    for (const actor of [w.e2, w.e3, w.mgr, w.mgrB]) {
      expect(DENIED).toContain((await download(actor, looseFile)).status);
    }
  });

  it('чужой файл нельзя удалить или прикрепить к своей задаче', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB]) {
      expect(DENIED).toContain((await actor.agent.delete(`/api/files/${looseFile}`)).status);
    }
    const hijack = await w.e2.agent
      .post('/api/tasks')
      .send({ title: 'Чужой файл', attachmentIds: [looseFile] });
    if (hijack.status === 201) {
      // Задача создана, но чужой файл к ней не привязан и по-прежнему недоступен.
      expect(DENIED).toContain((await download(w.e2, looseFile)).status);
    } else {
      expect([400, 403, 404]).toContain(hijack.status);
    }
    expect((await download(w.e1, looseFile)).status).toBe(200);
  });

  it('несуществующий файл — 404', async () => {
    const res = await download(w.admin, '00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
  });
});

describe('Файлы: проверка содержимого при загрузке', () => {
  it('корректный PDF принимается', async () => {
    expect((await uploadFile(w.e1, 'счёт.pdf')).status).toBe(201);
  });

  it('файл с подменённым расширением отклоняется (сигнатура не совпадает)', async () => {
    const pngAsPdf = await uploadFile(w.e1, 'счёт.pdf', PNG);
    expect(pngAsPdf.status).toBeGreaterThanOrEqual(400);
    expect(pngAsPdf.status).toBeLessThan(500);
    const exeAsPdf = await uploadFile(w.e1, 'отчёт.pdf', Buffer.from('MZ\x90\x00\x03\x00\x00\x00'));
    expect(exeAsPdf.status).toBeGreaterThanOrEqual(400);
    expect(exeAsPdf.status).toBeLessThan(500);
  });

  it('файл любого типа принимается и отдаётся только на скачивание', async () => {
    const res = await uploadFile(w.e1, 'данные.csv', Buffer.from('смета;100\n'));
    expect(res.status).toBe(201);
    expect(res.body.mime).toBe('application/octet-stream');
    const fileId = res.body.id as string;
    const download = await w.e1.agent.get(`/api/files/${fileId}/download`);
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain('attachment');
    expect((await w.e1.agent.get(`/api/files/${fileId}/preview`)).status).toBe(415);
  });

  it('если любые типы выключены в настройках, незнакомое расширение отклоняется', async () => {
    const full = await w.admin.agent.get('/api/settings/full');
    const files = full.body.files as Record<string, unknown>;
    const off = await w.admin.agent.patch('/api/settings/files').send({ ...files, anyType: false });
    expect(off.status).toBe(200);
    try {
      const res = await uploadFile(w.e1, 'вирус.exe', Buffer.from('MZ\x90\x00\x03\x00\x00\x00'));
      expect(res.status).toBe(415);
      expect((await uploadFile(w.e1, 'договор.pdf')).status).toBe(201);
    } finally {
      await w.admin.agent.patch('/api/settings/files').send({ ...files, anyType: true });
    }
  });

  it('загрузка без входа — 401', async () => {
    const res = await w.anonymous.post('/api/files').attach('file', PNG, { filename: 'a.png' });
    expect(res.status).toBe(401);
  });
});
