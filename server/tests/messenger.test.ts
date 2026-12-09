import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ChatDetail, ChatDto, FolderDto, MessageDto, MessagePage } from '@crm/shared';
import { isPublicAddress } from '../src/services/messenger/linkPreview';
import { resetSendRate } from '../src/services/messenger/access';
import { stemRu } from '../src/lib/stem';
import { type Actor, DENIED, PDF, type World, createWorld, html, uploadPdf } from './helpers';

let w: World;

const send = (actor: Actor, chatId: string, text: string, extra: Record<string, unknown> = {}) =>
  actor.agent
    .post(`/api/messenger/chats/${chatId}/messages`)
    .send({ clientId: randomUUID(), content: html(`<p>${text}</p>`), ...extra });

const chatsOf = async (actor: Actor): Promise<ChatDto[]> =>
  (await actor.agent.get('/api/messenger/chats')).body as ChatDto[];

const group = async (owner: Actor, members: Actor[], title = 'Группа'): Promise<string> => {
  const res = await owner.agent
    .post('/api/messenger/chats')
    .send({ type: 'group', title, memberIds: members.map((m) => m.id) });
  expect(res.status).toBe(201);
  return (res.body as ChatDetail).id;
};

beforeAll(async () => {
  w = await createWorld();
});

describe('личные чаты', () => {
  it('один чат на пару, «Избранное» с самим собой', async () => {
    const a = await w.e1.agent.post('/api/messenger/chats/direct').send({ userId: w.e2.id });
    const b = await w.e2.agent.post('/api/messenger/chats/direct').send({ userId: w.e1.id });
    expect(a.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    const self = await w.e1.agent.post('/api/messenger/chats/direct').send({ userId: w.e1.id });
    expect(self.body.isSelf).toBe(true);
    expect(self.body.id).not.toBe(a.body.id);
  });

  it('сообщение доходит, счётчик и прочтение работают', async () => {
    const chat = (await w.e1.agent.post('/api/messenger/chats/direct').send({ userId: w.e2.id }))
      .body as ChatDetail;
    const sent = await send(w.e1, chat.id, 'Привет, как дела?');
    expect(sent.status).toBe(201);
    const message = sent.body as MessageDto;
    expect(message.text).toContain('Привет');

    const mine = (await chatsOf(w.e2)).find((c) => c.id === chat.id);
    expect(mine?.unreadCount).toBe(1);
    expect(mine?.lastMessage?.text).toContain('Привет');

    const read = await w.e2.agent
      .post(`/api/messenger/chats/${chat.id}/read`)
      .send({ seq: message.seq });
    expect(read.status).toBe(204);
    expect((await chatsOf(w.e2)).find((c) => c.id === chat.id)?.unreadCount).toBe(0);
    const forAuthor = (await chatsOf(w.e1)).find((c) => c.id === chat.id);
    expect(forAuthor?.othersReadSeq).toBe(message.seq);
  });

  it('повторная отправка с тем же clientId не создаёт дубль', async () => {
    const chat = (await w.e1.agent.post('/api/messenger/chats/direct').send({ userId: w.e2.id }))
      .body as ChatDetail;
    const body = { clientId: randomUUID(), content: html('<p>Один раз</p>') };
    const first = await w.e1.agent.post(`/api/messenger/chats/${chat.id}/messages`).send(body);
    const second = await w.e1.agent.post(`/api/messenger/chats/${chat.id}/messages`).send(body);
    expect(second.body.id).toBe(first.body.id);
    const page = (await w.e1.agent.get(`/api/messenger/chats/${chat.id}/messages`))
      .body as MessagePage;
    expect(page.items.filter((m) => m.text === 'Один раз')).toHaveLength(1);
  });

  it('разметка чистится на сервере', async () => {
    const chat = (await w.e1.agent.post('/api/messenger/chats/direct').send({ userId: w.e2.id }))
      .body as ChatDetail;
    const res = await w.e1.agent.post(`/api/messenger/chats/${chat.id}/messages`).send({
      clientId: randomUUID(),
      content: html('<p>Текст<script>alert(1)</script><img src=x onerror=alert(1)></p>'),
    });
    expect(res.status).toBe(201);
    const stored = JSON.stringify(res.body);
    expect(stored).not.toContain('<script');
    expect(stored).not.toContain('onerror');
  });
});

describe('доступ', () => {
  let chatId: string;
  let messageId: string;
  let fileId: string;

  beforeAll(async () => {
    chatId = await group(w.e1, [w.e2], 'Закрытая');
    fileId = await uploadPdf(w.e1, 'договор.pdf');
    const res = await send(w.e1, chatId, 'Секретный текст', { attachments: [{ fileId }] });
    expect(res.status).toBe(201);
    messageId = res.body.id as string;
  });

  it('участник видит сообщение и файл', async () => {
    const page = (await w.e2.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    expect(page.items.some((m) => m.id === messageId)).toBe(true);
    expect((await w.e2.agent.get(`/api/files/${fileId}/download`)).status).toBe(200);
  });

  it('посторонний и администратор системы не читают чат и его файлы', async () => {
    for (const actor of [w.e3, w.admin, w.mgr]) {
      for (const url of [
        `/api/messenger/chats/${chatId}`,
        `/api/messenger/chats/${chatId}/messages`,
        `/api/messenger/chats/${chatId}/pinned`,
        `/api/messenger/chats/${chatId}/attachments?tab=files`,
        `/api/messenger/chats/${chatId}/search?q=Секретный`,
        `/api/messenger/messages/${messageId}`,
        `/api/messenger/messages/${messageId}/readers`,
        `/api/files/${fileId}/download`,
        `/api/files/${fileId}/preview`,
      ]) {
        expect(DENIED, url).toContain((await actor.agent.get(url)).status);
      }
      expect(DENIED).toContain((await send(actor, chatId, 'Влез')).status);
      expect(DENIED).toContain(
        (
          await actor.agent
            .post(`/api/messenger/messages/${messageId}/reactions`)
            .send({ emoji: '👍' })
        ).status,
      );
      expect(DENIED).toContain(
        (await actor.agent.delete(`/api/messenger/messages/${messageId}`)).status,
      );
      expect((await chatsOf(actor)).some((c) => c.id === chatId)).toBe(false);
      const found = await actor.agent.get('/api/messenger/search').query({ q: 'Секретный' });
      expect(JSON.stringify(found.body)).not.toContain('Секретный');
      const sync = await actor.agent.get('/api/messenger/sync').query({ after: 0 });
      expect(JSON.stringify(sync.body)).not.toContain('Секретный');
    }
  });

  it('без входа мессенджер закрыт', async () => {
    expect((await w.anonymous.get('/api/messenger/chats')).status).toBe(401);
  });

  it('удалённый из чата сразу теряет доступ, в том числе к файлам', async () => {
    const removed = await w.e1.agent.delete(`/api/messenger/chats/${chatId}/members/${w.e2.id}`);
    expect(removed.status).toBe(200);
    expect(DENIED).toContain(
      (await w.e2.agent.get(`/api/messenger/chats/${chatId}/messages`)).status,
    );
    expect(DENIED).toContain((await w.e2.agent.get(`/api/files/${fileId}/download`)).status);
  });

  it('администратор видит список чатов без переписки и может удалить чат', async () => {
    const list = await w.admin.agent.get('/api/messenger/admin/chats');
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain('Закрытая');
    expect(JSON.stringify(list.body)).not.toContain('Секретный');
    expect((await w.e1.agent.get('/api/messenger/admin/chats')).status).toBe(403);
    const dropped = await w.admin.agent.delete(`/api/messenger/admin/chats/${chatId}`);
    expect(dropped.status).toBe(204);
    expect((await w.e1.agent.get(`/api/messenger/chats/${chatId}`)).status).toBe(404);
  });
});

describe('группы и роли', () => {
  it('роли, передача владения, выход', async () => {
    const chatId = await group(w.mgr, [w.e1, w.e2], 'Роли');
    // обычный участник не управляет
    expect(
      (await w.e1.agent.patch(`/api/messenger/chats/${chatId}`).send({ title: 'Взлом' })).status,
    ).toBe(403);
    expect(
      (await w.e1.agent.delete(`/api/messenger/chats/${chatId}/members/${w.e2.id}`)).status,
    ).toBe(403);
    // назначение администратора
    const promoted = await w.mgr.agent
      .patch(`/api/messenger/chats/${chatId}/members/${w.e1.id}`)
      .send({ role: 'admin' });
    expect(promoted.status).toBe(200);
    expect(
      (await w.e1.agent.patch(`/api/messenger/chats/${chatId}`).send({ title: 'Новое имя' }))
        .status,
    ).toBe(200);
    // администратор не удаляет владельца
    expect(
      (await w.e1.agent.delete(`/api/messenger/chats/${chatId}/members/${w.mgr.id}`)).status,
    ).toBe(403);
    // передача владения
    const transfer = await w.mgr.agent
      .post(`/api/messenger/chats/${chatId}/transfer`)
      .send({ userId: w.e2.id });
    expect(transfer.status).toBe(200);
    const detail = (await w.e2.agent.get(`/api/messenger/chats/${chatId}`)).body as ChatDetail;
    expect(detail.myRole).toBe('owner');
    expect((await w.mgr.agent.post(`/api/messenger/chats/${chatId}/leave`)).status).toBe(204);
    expect(DENIED).toContain((await w.mgr.agent.get(`/api/messenger/chats/${chatId}`)).status);
    // системные сообщения есть в ленте
    const page = (await w.e2.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    expect(page.items.some((m) => m.kind === 'system')).toBe(true);
  });

  it('новый участник видит историю; запрет приглашать соблюдается', async () => {
    const res = await w.mgr.agent.post('/api/messenger/chats').send({
      type: 'group',
      title: 'Приглашения',
      memberIds: [w.e1.id],
      whoCanInvite: 'admins',
    });
    const chatId = (res.body as ChatDetail).id;
    await send(w.mgr, chatId, 'Старое сообщение');
    expect(
      (await w.e1.agent.post(`/api/messenger/chats/${chatId}/members`).send({ userIds: [w.e2.id] }))
        .status,
    ).toBe(403);
    expect(
      (
        await w.mgr.agent
          .post(`/api/messenger/chats/${chatId}/members`)
          .send({ userIds: [w.e2.id] })
      ).status,
    ).toBe(200);
    const page = (await w.e2.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    expect(page.items.some((m) => m.text === 'Старое сообщение')).toBe(true);
  });

  it('чужое сообщение правит только автор, удаляет автор или администратор чата', async () => {
    const chatId = await group(w.mgr, [w.e1, w.e2], 'Правки');
    const message = (await send(w.e1, chatId, 'Исходный')).body as MessageDto;
    expect(
      (
        await w.e2.agent
          .patch(`/api/messenger/messages/${message.id}`)
          .send({ content: html('<p>Чужая правка</p>') })
      ).status,
    ).toBe(403);
    expect((await w.e2.agent.delete(`/api/messenger/messages/${message.id}`)).status).toBe(403);
    const edited = await w.e1.agent
      .patch(`/api/messenger/messages/${message.id}`)
      .send({ content: html('<p>Исправлено</p>') });
    expect(edited.status).toBe(200);
    expect(edited.body.editedAt).not.toBeNull();
    expect((await w.mgr.agent.delete(`/api/messenger/messages/${message.id}`)).status).toBe(204);
    const page = (await w.e1.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    const gone = page.items.find((m) => m.id === message.id);
    expect(gone?.deleted).toBe(true);
    expect(gone?.text).toBe('');
  });

  it('реакции, ответ, тред, закрепление, пересылка', async () => {
    const chatId = await group(w.mgr, [w.e1, w.e2], 'Действия');
    const root = (await send(w.e1, chatId, 'Корневое сообщение')).body as MessageDto;

    const reacted = await w.e2.agent
      .post(`/api/messenger/messages/${root.id}/reactions`)
      .send({ emoji: '👍' });
    expect(reacted.status).toBe(200);
    expect((reacted.body as MessageDto).reactions[0]?.users).toHaveLength(1);

    const reply = await send(w.e2, chatId, 'Ответ', { replyToId: root.id });
    expect((reply.body as MessageDto).replyTo?.id).toBe(root.id);

    const inThread = await send(w.e2, chatId, 'В треде', { threadRootId: root.id });
    expect(inThread.status).toBe(201);
    const feed = (await w.e1.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    expect(feed.items.some((m) => m.text === 'В треде')).toBe(false);
    expect(feed.items.find((m) => m.id === root.id)?.threadCount).toBe(1);
    const thread = (
      await w.e1.agent
        .get(`/api/messenger/chats/${chatId}/messages`)
        .query({ threadRootId: root.id })
    ).body as MessagePage;
    expect(thread.items.some((m) => m.text === 'В треде')).toBe(true);

    expect(
      (await w.mgr.agent.post(`/api/messenger/messages/${root.id}/pin`).send({ pinned: true }))
        .status,
    ).toBe(200);
    const pinned = (await w.e1.agent.get(`/api/messenger/chats/${chatId}/pinned`))
      .body as MessageDto[];
    expect(pinned.map((m) => m.id)).toContain(root.id);

    const target = await group(w.e1, [w.e2], 'Куда пересылаем');
    const forwarded = await w.e1.agent
      .post('/api/messenger/messages/forward')
      .send({ messageIds: [root.id], chatIds: [target] });
    expect(forwarded.status).toBe(204);
    const targetFeed = (await w.e2.agent.get(`/api/messenger/chats/${target}/messages`))
      .body as MessagePage;
    expect(targetFeed.items.some((m) => m.forwardedFrom !== null)).toBe(true);
    // пересылать в чат, где не состоишь, нельзя
    const foreign = await group(w.e3, [], 'Чужой чат');
    expect(DENIED).toContain(
      (
        await w.e1.agent
          .post('/api/messenger/messages/forward')
          .send({ messageIds: [root.id], chatIds: [foreign] })
      ).status,
    );
  });

  it('упоминание попадает в колокольчик даже из чата без звука', async () => {
    const chatId = await group(w.mgr, [w.e1, w.e2], 'Упоминания');
    await w.e2.agent.patch(`/api/messenger/chats/${chatId}/state`).send({ mute: 'forever' });
    const res = await w.e1.agent.post(`/api/messenger/chats/${chatId}/messages`).send({
      clientId: randomUUID(),
      content: html(
        `<p><span data-type="mention" data-id="${w.e2.id}" data-label="Второй">@Второй</span> глянь</p>`,
      ),
    });
    expect(res.status).toBe(201);
    expect((res.body as MessageDto).mentionIds).toContain(w.e2.id);
    const bell = await w.e2.agent.get('/api/notifications');
    expect(JSON.stringify(bell.body)).toContain('chat_mention');
    const chat = (await chatsOf(w.e2)).find((c) => c.id === chatId);
    expect(chat?.unreadMention).toBe(true);
  });
});

describe('каналы и папки', () => {
  it('в канал пишут только владелец и администраторы, подписчик комментирует в треде', async () => {
    const res = await w.mgr.agent.post('/api/messenger/chats').send({
      type: 'channel',
      title: 'Новости компании',
      isPublic: true,
    });
    expect(res.status).toBe(201);
    const chatId = (res.body as ChatDetail).id;

    const catalog = await w.e3.agent.get('/api/messenger/channels');
    expect(JSON.stringify(catalog.body)).toContain('Новости компании');
    expect((await w.e3.agent.post(`/api/messenger/chats/${chatId}/join`)).status).toBe(200);

    const post = (await send(w.mgr, chatId, 'Важная новость')).body as MessageDto;
    expect((await send(w.e3, chatId, 'Я тоже хочу')).status).toBe(403);
    expect((await send(w.e3, chatId, 'Комментарий', { threadRootId: post.id })).status).toBe(201);
    expect(
      (await w.e3.agent.post(`/api/messenger/messages/${post.id}/reactions`).send({ emoji: '🔥' }))
        .status,
    ).toBe(200);

    await w.e3.agent.post(`/api/messenger/chats/${chatId}/read`).send({ seq: post.seq });
    const seen = (await w.mgr.agent.get(`/api/messenger/messages/${post.id}`)).body as MessageDto;
    expect(seen.views).toBeGreaterThanOrEqual(1);
  });

  it('закрытый канал не виден в каталоге и в него нельзя вступить', async () => {
    const res = await w.mgr.agent
      .post('/api/messenger/chats')
      .send({ type: 'channel', title: 'Закрытый канал' });
    const chatId = (res.body as ChatDetail).id;
    expect(JSON.stringify((await w.e3.agent.get('/api/messenger/channels')).body)).not.toContain(
      'Закрытый канал',
    );
    expect(DENIED).toContain((await w.e3.agent.post(`/api/messenger/chats/${chatId}/join`)).status);
  });

  it('папки личные: создание, чат в папке, чужую не изменить', async () => {
    const chatId = await group(w.e1, [w.e2], 'Для папки');
    const folder = await w.e1.agent
      .post('/api/messenger/folders')
      .send({ name: 'Работа', emoji: '💼' });
    expect(folder.status).toBe(201);
    const folderId = (folder.body as FolderDto[]).find((item) => item.name === 'Работа')?.id ?? '';
    const added = await w.e1.agent
      .post(`/api/messenger/folders/${folderId}/chats`)
      .send({ chatId, add: true });
    expect(added.status).toBe(200);
    expect((await chatsOf(w.e1)).find((c) => c.id === chatId)?.folderIds).toContain(folderId);
    expect(JSON.stringify((await w.e2.agent.get('/api/messenger/folders')).body)).not.toContain(
      'Работа',
    );
    expect(DENIED).toContain(
      (await w.e2.agent.patch(`/api/messenger/folders/${folderId}`).send({ name: 'Моё' })).status,
    );
    expect((await w.e1.agent.delete(`/api/messenger/folders/${folderId}`)).status).toBe(200);
  });
});

describe('поиск, лента, ограничения', () => {
  it('поиск учитывает формы слова', async () => {
    expect(stemRu('договоры')).toBe(stemRu('договора'));
    const chatId = await group(w.e1, [w.e2], 'Поиск');
    await send(w.e1, chatId, 'Подписали новые договоры с поставщиком');
    const global = await w.e2.agent.get('/api/messenger/search').query({ q: 'договора' });
    expect(global.status).toBe(200);
    expect(JSON.stringify(global.body)).toContain('договоры');
    const inChat = await w.e2.agent
      .get(`/api/messenger/chats/${chatId}/search`)
      .query({ q: 'поставщики' });
    expect(inChat.body).toHaveLength(1);
  });

  it('лента грузится курсором в обе стороны и окном вокруг сообщения', async () => {
    const chatId = await group(w.e1, [w.e2], 'Длинная');
    const seqs: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      resetSendRate();
      seqs.push(((await send(w.e1, chatId, `Сообщение ${i}`)).body as MessageDto).seq);
    }
    const url = `/api/messenger/chats/${chatId}/messages`;
    const last = (await w.e2.agent.get(url).query({ limit: 10 })).body as MessagePage;
    expect(last.items).toHaveLength(10);
    expect(last.hasBefore).toBe(true);
    expect(last.hasAfter).toBe(false);
    expect(last.items.at(-1)?.seq).toBe(seqs.at(-1));
    const older = (await w.e2.agent.get(url).query({ limit: 10, before: last.items[0]?.seq }))
      .body as MessagePage;
    expect(older.items.at(-1)?.seq).toBeLessThan(last.items[0]?.seq ?? 0);
    const around = (await w.e2.agent.get(url).query({ limit: 10, around: seqs[5] }))
      .body as MessagePage;
    expect(around.items.some((m) => m.seq === seqs[5])).toBe(true);
    expect(around.hasAfter).toBe(true);
    const newer = (await w.e2.agent.get(url).query({ limit: 10, after: around.items.at(-1)?.seq }))
      .body as MessagePage;
    expect(newer.items[0]?.seq).toBeGreaterThan(around.items.at(-1)?.seq ?? 0);
  });

  it('не больше 30 сообщений в минуту', async () => {
    const chatId = await group(w.wh, [w.e1], 'Спам');
    resetSendRate();
    let blocked = 0;
    for (let i = 0; i < 33; i += 1) {
      const res = await send(w.wh, chatId, `спам ${i}`);
      if (res.status === 429) blocked += 1;
    }
    expect(blocked).toBe(3);
  });

  it('чужой файл к сообщению не прикрепить', async () => {
    const chatId = await group(w.e1, [w.e2], 'Файлы');
    const foreign = await uploadPdf(w.e3, 'чужой.pdf');
    resetSendRate();
    const res = await send(w.e1, chatId, 'с чужим файлом', { attachments: [{ fileId: foreign }] });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('голосовое: принимается только звук', async () => {
    const bad = await w.e1.agent
      .post('/api/messenger/voice')
      .attach('file', PDF, { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const webm = Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01]),
      Buffer.from([0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84]),
      Buffer.from('webm'),
      Buffer.from([0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02]),
      Buffer.alloc(64),
    ]);
    const ok = await w.e1.agent
      .post('/api/messenger/voice')
      .attach('file', webm, { filename: 'voice.webm', contentType: 'audio/webm' });
    expect(ok.status).toBe(201);
  });

  it('предпросмотр ссылок не ходит во внутреннюю сеть', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.1',
      '169.254.169.254',
      '172.16.0.1',
      '::1',
      'fd00::1',
      '0.0.0.0',
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    for (const url of [
      'http://127.0.0.1:4000/api/health',
      'http://localhost/',
      'http://169.254.169.254/latest/meta-data',
    ]) {
      const res = await w.e1.agent.get('/api/messenger/link-preview').query({ url });
      expect(res.status).toBe(200);
      expect(res.body.preview).toBeNull();
    }
  });

  it('удаление пользователя: сообщения остаются, из чатов он выходит', async () => {
    const chatId = await group(w.mgrB, [w.e3], 'С уволенным');
    resetSendRate();
    await send(w.e3, chatId, 'Я ещё тут');
    expect((await w.admin.agent.delete(`/api/users/${w.e3.id}`)).status).toBeLessThan(300);
    const page = (await w.mgrB.agent.get(`/api/messenger/chats/${chatId}/messages`))
      .body as MessagePage;
    expect(page.items.some((m) => m.text === 'Я ещё тут')).toBe(true);
    const detail = (await w.mgrB.agent.get(`/api/messenger/chats/${chatId}`)).body as ChatDetail;
    expect(detail.members.some((m) => m.user.id === w.e3.id)).toBe(false);
  });
});
