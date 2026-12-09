import { Router } from 'express';
import {
  addMembersSchema,
  attachmentListSchema,
  channelCatalogSchema,
  chatSearchSchema,
  chatStateSchema,
  createChatSchema,
  deleteMessagesSchema,
  draftSchema,
  editMessageSchema,
  entityPreviewSchema,
  folderChatSchema,
  folderOrderSchema,
  folderSchema,
  forwardSchema,
  idSchema,
  linkPreviewQuerySchema,
  memberRoleSchema,
  messageListQuerySchema,
  messengerSearchSchema,
  openDirectSchema,
  paginationSchema,
  pinMessageSchema,
  reactionSchema,
  readChatSchema,
  sendMessageSchema,
  syncQuerySchema,
  transferOwnerSchema,
  updateChatSchema,
  type PresenceDto,
} from '@crm/shared';
import { toFileDto } from '../lib/dto';
import { badRequest, notFound, parse } from '../lib/errors';
import { currentUser, requirePermission } from '../middleware/auth';
import { onlineUserIds } from '../realtime/io';
import { storeVoiceFile, upload } from '../services/files';
import {
  addMembers,
  createChat,
  createFolder,
  deleteChat,
  deleteChatAsAdmin,
  deleteFolder,
  getChatDetail,
  joinChannel,
  leaveChat,
  listChannels,
  listChats,
  listChatsForAdmin,
  listFolders,
  openDirectChat,
  removeMember,
  reorderFolders,
  saveDraft,
  searchMessenger,
  setChatState,
  setFolderChat,
  setMemberRole,
  transferOwnership,
  updateChat,
  updateFolder,
} from '../services/messenger/chats';
import { getEntityPreview } from '../services/messenger/entities';
import { getLinkPreview, getPreviewImage } from '../services/messenger/linkPreview';
import {
  deleteMessages,
  editMessage,
  forwardMessages,
  getMessage,
  listChatAttachments,
  listMessages,
  listPinned,
  listReaders,
  markListened,
  markRead,
  sendMessage,
  setPinned,
  syncMessages,
  toggleReaction,
} from '../services/messenger/messages';
import { searchChatMessages } from '../services/messenger/search';

/**
 * Мессенджер. Каждый обработчик проверяет членство в чате внутри сервиса:
 * системная роль admin доступа к переписке не даёт.
 */
export const messengerRouter = Router();

const chatId = (value: unknown) => parse(idSchema, value);

// ───── Чаты ─────

messengerRouter.get('/chats', (req, res) => {
  res.json(listChats(currentUser(req)));
});

messengerRouter.post('/chats', (req, res) => {
  const input = parse(createChatSchema, req.body);
  res.status(201).json(createChat(currentUser(req), input, req));
});

messengerRouter.post('/chats/direct', (req, res) => {
  const { userId } = parse(openDirectSchema, req.body);
  res.json(openDirectChat(currentUser(req), userId));
});

messengerRouter.get('/chats/:id', (req, res) => {
  res.json(getChatDetail(currentUser(req), chatId(req.params.id)));
});

messengerRouter.patch('/chats/:id', (req, res) => {
  const input = parse(updateChatSchema, req.body);
  res.json(updateChat(currentUser(req), chatId(req.params.id), input, req));
});

messengerRouter.delete('/chats/:id', (req, res) => {
  deleteChat(currentUser(req), chatId(req.params.id), req);
  res.status(204).end();
});

messengerRouter.patch('/chats/:id/state', (req, res) => {
  const input = parse(chatStateSchema, req.body);
  res.json(setChatState(currentUser(req), chatId(req.params.id), input));
});

messengerRouter.post('/chats/:id/read', (req, res) => {
  const { seq } = parse(readChatSchema, req.body);
  markRead(currentUser(req), chatId(req.params.id), seq);
  res.status(204).end();
});

messengerRouter.put('/chats/:id/draft', (req, res) => {
  const { content } = parse(draftSchema, req.body);
  saveDraft(currentUser(req), chatId(req.params.id), content);
  res.status(204).end();
});

// ───── Участники ─────

messengerRouter.post('/chats/:id/members', (req, res) => {
  const { userIds } = parse(addMembersSchema, req.body);
  res.json(addMembers(currentUser(req), chatId(req.params.id), userIds, req));
});

messengerRouter.patch('/chats/:id/members/:userId', (req, res) => {
  const { role } = parse(memberRoleSchema, req.body);
  res.json(
    setMemberRole(currentUser(req), chatId(req.params.id), chatId(req.params.userId), role, req),
  );
});

messengerRouter.delete('/chats/:id/members/:userId', (req, res) => {
  res.json(removeMember(currentUser(req), chatId(req.params.id), chatId(req.params.userId), req));
});

messengerRouter.post('/chats/:id/transfer', (req, res) => {
  const { userId } = parse(transferOwnerSchema, req.body);
  res.json(transferOwnership(currentUser(req), chatId(req.params.id), userId, req));
});

messengerRouter.post('/chats/:id/leave', (req, res) => {
  leaveChat(currentUser(req), chatId(req.params.id), req);
  res.status(204).end();
});

messengerRouter.post('/chats/:id/join', (req, res) => {
  res.json(joinChannel(currentUser(req), chatId(req.params.id), req));
});

// ───── Сообщения ─────

messengerRouter.get('/chats/:id/messages', (req, res) => {
  const query = parse(messageListQuerySchema, req.query);
  res.json(listMessages(currentUser(req), chatId(req.params.id), query));
});

messengerRouter.post('/chats/:id/messages', (req, res) => {
  const input = parse(sendMessageSchema, req.body);
  res.status(201).json(sendMessage(currentUser(req), chatId(req.params.id), input));
});

messengerRouter.get('/chats/:id/pinned', (req, res) => {
  res.json(listPinned(currentUser(req), chatId(req.params.id)));
});

messengerRouter.get('/chats/:id/attachments', (req, res) => {
  const query = parse(attachmentListSchema, req.query);
  res.json(listChatAttachments(currentUser(req), chatId(req.params.id), query));
});

messengerRouter.get('/chats/:id/search', (req, res) => {
  const query = parse(chatSearchSchema, req.query);
  res.json(searchChatMessages(currentUser(req), chatId(req.params.id), query));
});

messengerRouter.post('/messages/forward', (req, res) => {
  forwardMessages(currentUser(req), parse(forwardSchema, req.body));
  res.status(204).end();
});

messengerRouter.post('/messages/delete', (req, res) => {
  const { messageIds } = parse(deleteMessagesSchema, req.body);
  deleteMessages(currentUser(req), messageIds);
  res.status(204).end();
});

messengerRouter.get('/messages/:id', (req, res) => {
  res.json(getMessage(currentUser(req), chatId(req.params.id)));
});

messengerRouter.patch('/messages/:id', (req, res) => {
  const { content } = parse(editMessageSchema, req.body);
  res.json(editMessage(currentUser(req), chatId(req.params.id), content));
});

messengerRouter.delete('/messages/:id', (req, res) => {
  deleteMessages(currentUser(req), [chatId(req.params.id)]);
  res.status(204).end();
});

messengerRouter.post('/messages/:id/reactions', (req, res) => {
  const { emoji } = parse(reactionSchema, req.body);
  res.json(toggleReaction(currentUser(req), chatId(req.params.id), emoji));
});

messengerRouter.post('/messages/:id/pin', (req, res) => {
  const { pinned } = parse(pinMessageSchema, req.body);
  res.json(setPinned(currentUser(req), chatId(req.params.id), pinned));
});

messengerRouter.get('/messages/:id/readers', (req, res) => {
  res.json(listReaders(currentUser(req), chatId(req.params.id)));
});

messengerRouter.post('/messages/:id/listened', (req, res) => {
  markListened(currentUser(req), chatId(req.params.id));
  res.status(204).end();
});

/** Голосовое сообщение: отдельная загрузка, тип проверяется по содержимому. */
messengerRouter.post('/voice', upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Запись не передана');
  const file = await storeVoiceFile(req.file, currentUser(req).id);
  res.status(201).json(toFileDto(file));
});

// ───── Папки ─────

messengerRouter.get('/folders', (req, res) => {
  res.json(listFolders(currentUser(req)));
});

messengerRouter.post('/folders', (req, res) => {
  res.status(201).json(createFolder(currentUser(req), parse(folderSchema, req.body)));
});

messengerRouter.put('/folders/order', (req, res) => {
  const { ids } = parse(folderOrderSchema, req.body);
  res.json(reorderFolders(currentUser(req), ids));
});

messengerRouter.patch('/folders/:id', (req, res) => {
  res.json(updateFolder(currentUser(req), chatId(req.params.id), parse(folderSchema, req.body)));
});

messengerRouter.delete('/folders/:id', (req, res) => {
  res.json(deleteFolder(currentUser(req), chatId(req.params.id)));
});

messengerRouter.post('/folders/:id/chats', (req, res) => {
  const input = parse(folderChatSchema, req.body);
  res.json(setFolderChat(currentUser(req), chatId(req.params.id), input.chatId, input.add));
});

// ───── Поиск, каталог, служебное ─────

messengerRouter.get('/search', (req, res) => {
  const { q } = parse(messengerSearchSchema, req.query);
  res.json(searchMessenger(currentUser(req), q));
});

messengerRouter.get('/channels', (req, res) => {
  const { search } = parse(channelCatalogSchema, req.query);
  res.json(listChannels(currentUser(req), search));
});

messengerRouter.get('/presence', (_req, res) => {
  const body: PresenceDto = { online: onlineUserIds() };
  res.json(body);
});

messengerRouter.get('/sync', (req, res) => {
  const { after } = parse(syncQuerySchema, req.query);
  res.json(syncMessages(currentUser(req), after));
});

messengerRouter.get('/link-preview', async (req, res) => {
  const { url } = parse(linkPreviewQuerySchema, req.query);
  res.json({ preview: await getLinkPreview(url) });
});

messengerRouter.get('/link-image', async (req, res) => {
  const { url } = parse(linkPreviewQuerySchema, req.query);
  const image = await getPreviewImage(url);
  if (!image) throw notFound('Изображение недоступно');
  res
    .set({
      'Content-Type': image.contentType,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    })
    .send(image.body);
});

messengerRouter.get('/entity-preview', (req, res) => {
  const { type, id } = parse(entityPreviewSchema, req.query);
  res.json(getEntityPreview(currentUser(req), type, id));
});

// ───── Администратор системы: список чатов без переписки ─────

messengerRouter.get('/admin/chats', requirePermission('settings.manage'), (req, res) => {
  const { page, limit } = parse(paginationSchema, req.query);
  res.json(listChatsForAdmin(page, limit));
});

messengerRouter.delete('/admin/chats/:id', requirePermission('settings.manage'), (req, res) => {
  deleteChatAsAdmin(chatId(req.params.id), req);
  res.status(204).end();
});
