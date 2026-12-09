import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Pencil, Reply, Send, SmilePlus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { fullName, type CommentDto, type FileDto, type RichTextInput } from '@crm/shared';
import { commentsApi, taskKeys, tasksApi } from '@/api/tasks';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { RichTextEditor, RichTextView } from '@/features/editor';
import { EmojiPicker } from '@/features/messenger/emoji-picker';
import { useCurrentUser } from '@/hooks/useAuth';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { AttachmentList } from '../attachment-list';

interface Thread {
  root: CommentDto;
  replies: CommentDto[];
}

/** Группирует ленту в ветки: корневой комментарий и все ответы под ним (любой глубины). */
function buildThreads(comments: CommentDto[]): Thread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootOf = (comment: CommentDto): string => {
    let current = comment;
    for (let depth = 0; depth < 50 && current.parentId; depth += 1) {
      const parent = byId.get(current.parentId);
      if (!parent) break;
      current = parent;
    }
    return current.id;
  };
  const threads = new Map<string, Thread>();
  for (const comment of comments) {
    const rootId = rootOf(comment);
    if (rootId === comment.id) threads.set(comment.id, { root: comment, replies: [] });
  }
  for (const comment of comments) {
    const rootId = rootOf(comment);
    if (rootId !== comment.id) threads.get(rootId)?.replies.push(comment);
  }
  return [...threads.values()];
}

function CommentItem({
  comment,
  meId,
  highlighted,
  replyTarget,
  canReply,
  onReply,
  onChanged,
}: {
  comment: CommentDto;
  meId: string;
  highlighted: boolean;
  replyTarget?: CommentDto;
  canReply: boolean;
  onReply: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<RichTextInput | null>(comment.body);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('empty');
      return commentsApi.update(comment.id, draft);
    },
    onSuccess: () => {
      setEditing(false);
      onChanged();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Комментарий не может быть пустым')),
  });

  const remove = useMutation({
    mutationFn: () => commentsApi.remove(comment.id),
    onSuccess: () => {
      setConfirmDelete(false);
      onChanged();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить комментарий')),
  });

  const react = useMutation({
    mutationFn: (emoji: string) => commentsApi.react(comment.id, emoji),
    onSuccess: onChanged,
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось поставить реакцию')),
  });

  if (comment.deleted) {
    return (
      <div className="rounded-md px-3 py-2 text-[13px] italic text-subtle-foreground">
        Комментарий удалён
      </div>
    );
  }

  return (
    <article
      className={cn(
        'group flex gap-3 rounded-xl px-3 py-2.5 transition-colors',
        highlighted && 'bg-success/10 ring-1 ring-success/25',
      )}
    >
      <Avatar user={comment.author} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-semibold">{fullName(comment.author)}</span>
          <time className="text-xs text-subtle-foreground" dateTime={comment.createdAt}>
            {formatDateTime(comment.createdAt)}
          </time>
          {comment.editedAt && <span className="text-xs text-subtle-foreground">изменён</span>}
          {highlighted && (
            <span className="rounded-full bg-success/20 px-1.5 text-[11px] font-medium text-success-text">
              новый
            </span>
          )}
        </header>

        {replyTarget && !replyTarget.deleted && (
          <p className="mt-1 truncate border-l-2 border-accent/50 pl-2 text-xs text-muted-foreground">
            В ответ {fullName(replyTarget.author)}
          </p>
        )}

        {editing ? (
          <div className="mt-2 flex flex-col gap-2">
            <RichTextEditor
              compact
              emoji
              autoFocus
              aria-label="Редактирование комментария"
              value={draft}
              onChange={setDraft}
              onSubmit={() => save.mutate()}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
                Отмена
              </Button>
              <Button
                size="sm"
                onClick={() => save.mutate()}
                loading={save.isPending}
                disabled={!draft}
              >
                Сохранить
              </Button>
            </div>
          </div>
        ) : (
          <>
            <RichTextView value={comment.body} className="mt-1" />
            <AttachmentList files={comment.attachments} className="mt-2" />
            {comment.reactions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {comment.reactions.map((reaction) => {
                  const mine = reaction.users.some((user) => user.id === meId);
                  return (
                    <button
                      key={reaction.emoji}
                      type="button"
                      disabled={!canReply || react.isPending}
                      aria-pressed={mine}
                      title={reaction.users.map((user) => user.name).join(', ')}
                      onClick={() => react.mutate(reaction.emoji)}
                      className={cn(
                        'flex h-7 items-center gap-1 rounded-full border px-2 text-[13px] transition',
                        mine
                          ? 'border-accent/50 bg-accent/15 text-accent-text'
                          : 'bg-surface/70 text-muted-foreground enabled:hover:bg-fill/15',
                      )}
                    >
                      <span>{reaction.emoji}</span>
                      <span className="text-xs font-semibold tabular-nums">
                        {reaction.users.length}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="mt-1 flex flex-wrap gap-1 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
              {canReply && (
                <EmojiPicker align="start" onSelect={(emoji) => react.mutate(emoji)}>
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
                    <SmilePlus aria-hidden />
                    Реакция
                  </Button>
                </EmojiPicker>
              )}
              {canReply && (
                <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onReply}>
                  <Reply aria-hidden />
                  Ответить
                </Button>
              )}
              {comment.canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setDraft(comment.body);
                    setEditing(true);
                  }}
                >
                  <Pencil aria-hidden />
                  Изменить
                </Button>
              )}
              {comment.canDelete && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-danger-text"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 aria-hidden />
                  Удалить
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Удалить комментарий?"
        description="Это действие нельзя отменить."
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </article>
  );
}

/** Вкладка «Комментарии»: лента с ответами, новые подсвечены, форма с @упоминаниями и файлами. */
export function CommentsTab({ taskId, canComment }: { taskId: string; canComment: boolean }) {
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: taskKeys.comments(taskId),
    queryFn: () => commentsApi.list(taskId),
  });

  const [body, setBody] = useState<RichTextInput | null>(null);
  const [files, setFiles] = useState<FileDto[]>([]);
  const [replyTo, setReplyTo] = useState<CommentDto | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  // Комментарии, которые были непрочитанными при открытии: подсветка живёт, пока открыта карточка.
  const [highlighted, setHighlighted] = useState<ReadonlySet<string>>(new Set());
  const marking = useRef(false);

  const comments = useMemo(() => query.data ?? [], [query.data]);
  const byId = useMemo(() => new Map(comments.map((item) => [item.id, item])), [comments]);
  const threads = useMemo(() => buildThreads(comments), [comments]);

  useEffect(() => {
    const unread = comments.filter((comment) => comment.unread && !comment.deleted);
    if (unread.length === 0 || marking.current) return;
    setHighlighted((current) => new Set([...current, ...unread.map((comment) => comment.id)]));
    marking.current = true;
    tasksApi
      .markRead(taskId)
      .then(() => queryClient.invalidateQueries({ queryKey: taskKeys.all }))
      .catch(() => undefined)
      .finally(() => {
        marking.current = false;
      });
  }, [comments, taskId, queryClient]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: taskKeys.all });
  };

  const send = useMutation({
    mutationFn: () => {
      if (!body) throw new Error('empty');
      return commentsApi.create(taskId, {
        body,
        parentId: replyTo?.id ?? null,
        attachmentIds: files.map((file) => file.id),
      });
    },
    onSuccess: (created) => {
      queryClient.setQueryData<CommentDto[]>(taskKeys.comments(taskId), (current) =>
        current ? [...current, created] : [created],
      );
      setBody(null);
      setFiles([]);
      setReplyTo(null);
      setEditorKey((key) => key + 1);
      refresh();
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось отправить комментарий')),
  });

  const canSend = Boolean(body) || files.length > 0;
  const submit = () => {
    if (!body) {
      if (files.length > 0) toast.error('Добавьте текст к вложениям');
      return;
    }
    if (!send.isPending) send.mutate();
  };

  return (
    <div className="flex flex-col gap-3">
      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : query.isError ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {getErrorMessage(query.error, 'Не удалось загрузить комментарии')}
        </p>
      ) : threads.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-muted-foreground">
          <MessageSquare className="size-6 text-subtle-foreground" aria-hidden />
          Комментариев пока нет
        </div>
      ) : (
        <ol className="flex flex-col gap-1">
          {threads.map(({ root, replies }) => (
            <li key={root.id}>
              <CommentItem
                comment={root}
                meId={user.id}
                highlighted={highlighted.has(root.id)}
                canReply={canComment}
                onReply={() => setReplyTo(root)}
                onChanged={refresh}
              />
              {replies.length > 0 && (
                <ol className="ml-5 flex flex-col gap-1 border-l pl-2 sm:ml-8">
                  {replies.map((reply) => (
                    <li key={reply.id}>
                      <CommentItem
                        comment={reply}
                        meId={user.id}
                        highlighted={highlighted.has(reply.id)}
                        replyTarget={
                          reply.parentId && reply.parentId !== root.id
                            ? byId.get(reply.parentId)
                            : undefined
                        }
                        canReply={canComment}
                        onReply={() => setReplyTo(reply)}
                        onChanged={refresh}
                      />
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ol>
      )}

      {canComment && (
        <div className="flex gap-3 border-t pt-3">
          <Avatar user={user} size="sm" className="mt-1 hidden sm:flex" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {replyTo && (
              <div className="flex items-center gap-2 rounded-md bg-accent/10 px-3 py-1.5 text-[13px]">
                <Reply className="size-3.5 shrink-0 text-accent-text" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  Ответ для {fullName(replyTo.author)}
                </span>
                <button
                  type="button"
                  className="flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-fill/20 hover:text-foreground"
                  aria-label="Отменить ответ"
                  onClick={() => setReplyTo(null)}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            )}
            <RichTextEditor
              key={editorKey}
              compact
              emoji
              aria-label="Новый комментарий"
              value={null}
              onChange={setBody}
              onSubmit={submit}
              onFiles={(added) => setFiles((current) => [...current, ...added])}
              placeholder="Написать комментарий… @ — упомянуть коллегу"
            />
            <AttachmentList
              files={files}
              onRemove={(file) =>
                setFiles((current) => current.filter((item) => item.id !== file.id))
              }
            />
            <div className="flex items-center justify-end gap-3">
              <span className="hidden text-xs text-subtle-foreground md:inline">
                Ctrl + Enter — отправить
              </span>
              <Button size="sm" onClick={submit} loading={send.isPending} disabled={!canSend}>
                <Send aria-hidden />
                Отправить
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
