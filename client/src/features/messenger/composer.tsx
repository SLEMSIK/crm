import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { JSONContent } from '@tiptap/core';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import {
  Bold,
  Code,
  Italic,
  Link2,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  SendHorizontal,
  Smile,
  Strikethrough,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CHAT_IMAGE_MIMES,
  MESSENGER_LIMITS,
  fullName,
  type ChatDetail,
  type MessageRef,
  type RichTextInput,
} from '@crm/shared';
import { filesApi } from '@/api';
import { useDebounce } from '@/hooks/useDebounce';
import { useIsMobile } from '@/hooks/useMediaQuery';
import { fileRulesSnapshot, useFileRules } from '@/hooks/useSettings';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { AttachmentTray, type PendingAttachment } from './composer-attachments';
import {
  MENTION_ALL_ID,
  buildComposerExtensions,
  type ComposerKeys,
  type MentionItem,
} from './composer-mention';
import { EmojiPicker } from './emoji-picker';
import { applyUpdate, sendMessage } from './feeds';
import { emitTyping, useMe } from './hooks';
import { LinkPreviewBar } from './link-preview-bar';
import { patchChat } from './realtime';
import type { ViewMessage } from './store';
import { VoiceRecorderPanel, useVoiceRecorder, voiceSupported } from './voice-recorder';

export interface ComposerHandle {
  /** Файлы, перетащенные в окно чата. */
  addFiles: (files: File[]) => void;
  focus: () => void;
}

export interface ComposerProps {
  chat: ChatDetail;
  /** Обсуждение (тред), в которое пишем; null — основная лента. */
  threadRootId: string | null;
  replyTo: MessageRef | null;
  onCancelReply: () => void;
  /** Своё сообщение, которое редактируется. */
  editing: ViewMessage | null;
  onCancelEdit: () => void;
  /** Стрелка вверх в пустом поле: редактировать своё последнее сообщение. */
  onEditLast: () => void;
  /** Сообщение ушло — лента прокручивается вниз. */
  onSent: () => void;
}

const DRAFT_DELAY_MS = 800;
const LINK_DELAY_MS = 600;
/** Удержание дольше — запись уходит при отпускании; короче — запись фиксируется. */
const HOLD_SEND_MS = 600;
/** Сдвиг пальца влево при удержании — отмена записи. */
const HOLD_CANCEL_PX = 80;
const MENTION_LIMIT = 8;

const FIRST_LINK = /href="(https?:\/\/[^"]+)"/i;

const decodeHref = (value: string) =>
  value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

const contentOf = (value: { json: unknown; html: string } | null): JSONContent | string => {
  if (!value) return '';
  if (value.json && typeof value.json === 'object') return value.json as JSONContent;
  return value.html;
};

/** Размеры картинки нужны ленте заранее, чтобы сообщение не «прыгало» при загрузке. */
function measureImage(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : null,
      );
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function IconButton({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-5',
        className,
      )}
    >
      {children}
    </button>
  );
}

function FormatButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      // Кнопки панели не должны забирать выделение у поля.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-fill/15 hover:text-foreground [&_svg]:size-4',
        active && 'bg-accent/15 text-accent-text',
      )}
    >
      {children}
    </button>
  );
}

/** Панель форматирования над выделенным текстом. */
function FormatBubble({ editor }: { editor: Editor }) {
  const [linkMode, setLinkMode] = useState(false);
  const [url, setUrl] = useState('');
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      code: current.isActive('code'),
      link: current.isActive('link'),
    }),
  });

  const applyLink = () => {
    const href = url.trim();
    if (!href) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else {
      const normalized = /^(https?:|mailto:|tel:)/i.test(href) ? href : `https://${href}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    }
    setLinkMode(false);
  };

  return (
    <BubbleMenu
      editor={editor}
      options={{ placement: 'top', offset: 8 }}
      className="glass-strong z-40 flex items-center gap-0.5 rounded-lg p-1 shadow-glass"
    >
      {linkMode ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            applyLink();
          }}
        >
          <input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setLinkMode(false);
                editor.commands.focus();
              }
            }}
            placeholder="https://example.com"
            aria-label="Адрес ссылки"
            className="h-8 w-48 rounded-md border bg-surface/70 px-2 text-[13px] outline-none focus:border-accent"
          />
          <button
            type="submit"
            className="h-8 rounded-md bg-primary px-2.5 text-[13px] font-medium text-primary-foreground"
          >
            Ок
          </button>
        </form>
      ) : (
        <>
          <FormatButton
            label="Жирный"
            active={state.bold}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold aria-hidden />
          </FormatButton>
          <FormatButton
            label="Курсив"
            active={state.italic}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic aria-hidden />
          </FormatButton>
          <FormatButton
            label="Зачёркнутый"
            active={state.strike}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough aria-hidden />
          </FormatButton>
          <FormatButton
            label="Код"
            active={state.code}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code aria-hidden />
          </FormatButton>
          <FormatButton
            label="Ссылка"
            active={state.link}
            onClick={() => {
              setUrl(String(editor.getAttributes('link').href ?? ''));
              setLinkMode(true);
            }}
          >
            <Link2 aria-hidden />
          </FormatButton>
        </>
      )}
    </BubbleMenu>
  );
}

/** Плашка над полем: на что отвечаем или что редактируем. */
function ContextBar({
  icon,
  title,
  text,
  cancelLabel,
  onCancel,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  cancelLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="flex items-center gap-2.5 px-1">
      <span className="flex size-8 shrink-0 items-center justify-center text-accent-text [&_svg]:size-[18px]">
        {icon}
      </span>
      <div className="min-w-0 flex-1 border-l-2 border-accent pl-2.5 text-[13px] leading-snug">
        <p className="truncate font-medium text-accent-text">{title}</p>
        <p className="truncate text-muted-foreground">{text || 'Сообщение'}</p>
      </div>
      <button
        type="button"
        onClick={onCancel}
        aria-label={cancelLabel}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

interface DraftSnapshot {
  content: RichTextInput | null;
  text: string;
}

/** Поле ввода: текст с форматированием, вложения, голосовые, ответ и правка. */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(
  (
    { chat, threadRootId, replyTo, onCancelReply, editing, onCancelEdit, onEditLast, onSent },
    ref,
  ) => {
    const me = useMe();
    const queryClient = useQueryClient();
    const isMobile = useIsMobile();
    const fileRules = useFileRules();
    const isMain = threadRootId === null;
    const canWrite = !isMain || chat.can.post;

    const fileInputRef = useRef<HTMLInputElement>(null);
    const editorRef = useRef<Editor | null>(null);
    const mentionOpen = useRef(false);

    const [items, setItems] = useState<PendingAttachment[]>([]);
    const itemsRef = useRef(items);
    itemsRef.current = items;
    const controllers = useRef(new Map<string, AbortController>());

    const [linkUrl, setLinkUrl] = useState<string | null>(null);
    const [dismissedUrl, setDismissedUrl] = useState<string | null>(null);

    const [holding, setHolding] = useState(false);
    const [cancelArmed, setCancelArmed] = useState(false);
    const [voiceSending, setVoiceSending] = useState(false);
    const hold = useRef<{ x: number; at: number } | null>(null);
    const tapToSend = useRef(false);
    const finishing = useRef(false);

    // ───── Черновик ─────

    const latestDraft = useRef<DraftSnapshot>({ content: null, text: '' });
    const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const draftSaved = useRef(chat.draftContent !== null);
    const stash = useRef<JSONContent | null>(null);

    const saveDraft = useCallback(() => {
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = null;
      if (!isMain) return;
      const { content, text } = latestDraft.current;
      if (!content && !draftSaved.current) return;
      draftSaved.current = content !== null;
      patchChat(queryClient, chat.id, (current) => ({
        ...current,
        draft: content ? text.slice(0, 140) : null,
      }));
      queryClient.setQueryData<ChatDetail>(messengerKeys.chat(chat.id), (current) =>
        current
          ? {
              ...current,
              draftContent: content ? { json: content.json, html: content.html } : null,
            }
          : current,
      );
      void messengerApi.saveDraft(chat.id, content).catch(() => undefined);
    }, [chat.id, isMain, queryClient]);

    // Смена чата или уход со страницы: несохранённый черновик уходит на сервер сразу.
    useEffect(
      () => () => {
        if (draftTimer.current) saveDraft();
      },
      [saveDraft],
    );

    // ───── Вложения ─────

    const patchItem = useCallback((key: string, change: Partial<PendingAttachment>) => {
      setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));
    }, []);

    const upload = useCallback(
      (item: Pick<PendingAttachment, 'key' | 'file' | 'width' | 'height'>) => {
        const controller = new AbortController();
        controllers.current.set(item.key, controller);
        patchItem(item.key, { status: 'uploading', progress: 0 });
        filesApi
          .upload(item.file, (progress) => patchItem(item.key, { progress }), controller.signal)
          .then((file) => {
            if (controller.signal.aborted) {
              void filesApi.remove(file.id).catch(() => undefined);
              return;
            }
            patchItem(item.key, {
              status: 'done',
              progress: 100,
              uploaded: { ...file, width: item.width, height: item.height, voice: null },
            });
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            patchItem(item.key, { status: 'error' });
            toast.error(`«${item.file.name}»: ${getErrorMessage(error, 'не удалось загрузить')}`);
          })
          .finally(() => controllers.current.delete(item.key));
      },
      [patchItem],
    );

    const addFiles = useCallback(
      (files: File[]) => {
        if (files.length === 0) return;
        const rules = fileRulesSnapshot();
        let room = MESSENGER_LIMITS.attachmentsPerMessage - itemsRef.current.length;
        const accepted: File[] = [];
        for (const file of files) {
          if (!rules.allows(file.name)) {
            toast.error(`«${file.name}»: недопустимый тип файла`);
          } else if (file.size > rules.maxBytes) {
            toast.error(`«${file.name}»: файл больше ${rules.maxMb} МБ`);
          } else if (room <= 0) {
            toast.error(
              `К сообщению можно прикрепить не больше ${MESSENGER_LIMITS.attachmentsPerMessage} файлов`,
            );
            break;
          } else {
            accepted.push(file);
            room -= 1;
          }
        }
        for (const file of accepted) {
          const key = crypto.randomUUID();
          const isImage = CHAT_IMAGE_MIMES.includes(file.type);
          const previewUrl = isImage ? URL.createObjectURL(file) : null;
          const item: PendingAttachment = {
            key,
            file,
            previewUrl,
            width: null,
            height: null,
            status: 'uploading',
            progress: 0,
            uploaded: null,
          };
          setItems((list) => [...list, item]);
          void (previewUrl ? measureImage(previewUrl) : Promise.resolve(null)).then((size) => {
            // Пока мерили картинку, вложение могли убрать.
            if (!itemsRef.current.some((current) => current.key === key)) return;
            const sized = { key, file, width: size?.width ?? null, height: size?.height ?? null };
            patchItem(key, { width: sized.width, height: sized.height });
            upload(sized);
          });
        }
        editorRef.current?.commands.focus();
      },
      [patchItem, upload],
    );
    const addFilesRef = useRef(addFiles);
    addFilesRef.current = addFiles;

    const removeItem = useCallback((key: string) => {
      const item = itemsRef.current.find((current) => current.key === key);
      if (!item) return;
      controllers.current.get(key)?.abort();
      controllers.current.delete(key);
      if (item.uploaded) void filesApi.remove(item.uploaded.id).catch(() => undefined);
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setItems((list) => list.filter((current) => current.key !== key));
    }, []);

    const retryItem = useCallback(
      (key: string) => {
        const item = itemsRef.current.find((current) => current.key === key);
        if (item) upload(item);
      },
      [upload],
    );

    // Уход из чата: незавершённые загрузки отменяются, неотправленные файлы удаляются.
    useEffect(() => {
      const active = controllers.current;
      return () => {
        active.forEach((controller) => controller.abort());
        active.clear();
        for (const item of itemsRef.current) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          if (item.uploaded) void filesApi.remove(item.uploaded.id).catch(() => undefined);
        }
      };
    }, []);

    // ───── Редактор ─────

    const latest = useRef({
      chat,
      replyTo,
      editing,
      onCancelReply,
      onCancelEdit,
      onEditLast,
      onSent,
    });
    latest.current = { chat, replyTo, editing, onCancelReply, onCancelEdit, onEditLast, onSent };
    const linkRef = useRef<string | null>(null);

    const submit = useCallback(() => {
      const editor = editorRef.current;
      if (!editor) return;
      const current = latest.current;
      const text = editor.getText().trim();
      const content: RichTextInput | null =
        text === '' ? null : { json: editor.getJSON(), html: editor.getHTML() };

      if (current.editing) {
        if (!content) return;
        const { id } = current.editing;
        current.onCancelEdit();
        messengerApi
          .edit(id, content)
          .then(applyUpdate)
          .catch((error: unknown) =>
            toast.error(getErrorMessage(error, 'Не удалось сохранить изменения')),
          );
        return;
      }

      const pending = itemsRef.current;
      if (pending.some((item) => item.status === 'uploading')) {
        toast('Дождитесь загрузки файлов');
        return;
      }
      const attachments = pending.flatMap((item) => (item.uploaded ? [item.uploaded] : []));
      if (!content && attachments.length === 0) return;

      void sendMessage(me, current.chat.id, threadRootId, {
        content,
        text,
        attachments,
        voice: null,
        replyTo: current.replyTo,
        linkPreviewUrl: content ? linkRef.current : null,
      });

      for (const item of pending) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      setItems([]);
      itemsRef.current = [];
      editor.commands.clearContent();
      setLinkUrl(null);
      setDismissedUrl(null);
      latestDraft.current = { content: null, text: '' };
      saveDraft();
      current.onCancelReply();
      current.onSent();
      editor.commands.focus();
    }, [me, saveDraft, threadRootId]);

    const isMobileRef = useRef(isMobile);
    isMobileRef.current = isMobile;

    const keys = useRef<ComposerKeys>({
      onEnter: () => false,
      onSubmit: () => false,
      onArrowUp: () => false,
      onEscape: () => false,
    });
    keys.current = {
      onEnter: () => {
        const editor = editorRef.current;
        // На телефоне Enter — новая строка; в списке и блоке кода — тоже.
        if (!editor || isMobileRef.current) return false;
        if (editor.isActive('codeBlock') || editor.isActive('listItem')) return false;
        submit();
        return true;
      },
      onSubmit: () => {
        submit();
        return true;
      },
      onArrowUp: () => {
        const editor = editorRef.current;
        if (!editor?.isEmpty || latest.current.editing || itemsRef.current.length > 0) return false;
        latest.current.onEditLast();
        return true;
      },
      onEscape: () => {
        if (latest.current.editing) latest.current.onCancelEdit();
        else if (latest.current.replyTo) latest.current.onCancelReply();
        else return false;
        return true;
      },
    };

    const getMentionItems = useCallback(
      (query: string): MentionItem[] => {
        const { chat: current } = latest.current;
        const needle = query.trim().toLowerCase();
        const result: MentionItem[] = [];
        if (
          current.can.mentionAll &&
          current.type !== 'direct' &&
          (needle === '' || 'все'.startsWith(needle) || 'all'.startsWith(needle))
        ) {
          result.push({ id: MENTION_ALL_ID, label: 'все', user: null });
        }
        for (const member of current.members) {
          if (result.length >= MENTION_LIMIT) break;
          if (member.user.id === me.id || member.user.status !== 'active') continue;
          const name = fullName(member.user);
          if (needle === '' || name.toLowerCase().includes(needle)) {
            result.push({ id: member.user.id, label: name, user: member.user });
          }
        }
        return result;
      },
      [me.id],
    );
    const getMentionItemsRef = useRef(getMentionItems);
    getMentionItemsRef.current = getMentionItems;

    const extensions = useMemo(
      () =>
        buildComposerExtensions({
          placeholder: isMain ? 'Сообщение' : 'Ответить в обсуждении',
          getItems: (query) => getMentionItemsRef.current(query),
          mentionOpen,
          keys,
        }),
      [isMain],
    );

    const editor = useEditor({
      extensions,
      content: isMain ? contentOf(chat.draftContent) : '',
      editorProps: {
        attributes: {
          class: 'rte-content msg-editor scrollbar-thin',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': 'Сообщение',
        },
        handlePaste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (files.length === 0) return false;
          event.preventDefault();
          addFilesRef.current(files);
          return true;
        },
        handleDrop: (_view, event) => {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length === 0) return false;
          event.preventDefault();
          event.stopPropagation();
          addFilesRef.current(files);
          return true;
        },
      },
      onUpdate: ({ editor: current }) => {
        if (latest.current.editing) return;
        const text = current.getText().trim();
        const html = current.getHTML();
        if (text !== '') emitTyping(latest.current.chat.id, threadRootId);
        const href = FIRST_LINK.exec(html)?.[1];
        setLinkUrl(href ? decodeHref(href) : null);
        if (!isMain) return;
        latestDraft.current = {
          content: text === '' ? null : { json: current.getJSON(), html },
          text,
        };
        if (draftTimer.current) clearTimeout(draftTimer.current);
        draftTimer.current = setTimeout(saveDraft, DRAFT_DELAY_MS);
      },
    });

    useEffect(() => {
      editorRef.current = editor;
    }, [editor]);

    const { empty } = useEditorState({
      editor,
      selector: ({ editor: current }) => ({ empty: current.getText().trim() === '' }),
    });

    // Вход в редактирование: набранный текст откладывается и возвращается после.
    const editingId = editing?.id ?? null;
    useEffect(() => {
      const current = latest.current.editing;
      if (current) {
        stash.current ??= editor.getJSON();
        editor.commands.setContent(contentOf(current.content), { emitUpdate: false });
        editor.commands.focus('end');
      } else if (stash.current) {
        editor.commands.setContent(stash.current, { emitUpdate: false });
        stash.current = null;
        editor.commands.focus('end');
      }
    }, [editor, editingId]);

    const replyId = replyTo?.id ?? null;
    useEffect(() => {
      if (replyId) editor.commands.focus('end');
    }, [editor, replyId]);

    useImperativeHandle(
      ref,
      () => ({
        addFiles: (files) => addFilesRef.current(files),
        focus: () => editorRef.current?.commands.focus('end'),
      }),
      [],
    );

    // ───── Карточка ссылки ─────

    const debouncedUrl = useDebounce(linkUrl, LINK_DELAY_MS);
    const previewQuery = useQuery({
      queryKey: messengerKeys.linkPreview(debouncedUrl ?? ''),
      queryFn: () => messengerApi.linkPreview(debouncedUrl ?? ''),
      enabled: debouncedUrl !== null && !editing,
      staleTime: 10 * 60_000,
      retry: false,
    });
    const linkActive = linkUrl !== null && linkUrl !== dismissedUrl && !editing;
    const preview =
      linkActive && debouncedUrl === linkUrl && previewQuery.data ? previewQuery.data : null;
    // Карточка ещё не пришла — сервер сам подставит её позже; пришло «нет карточки» — не просим.
    linkRef.current =
      linkActive && !(debouncedUrl === linkUrl && previewQuery.data === null) ? linkUrl : null;

    // ───── Голосовое сообщение ─────

    const finishVoiceRef = useRef<() => void>(() => undefined);
    const recorder = useVoiceRecorder({ onLimit: () => finishVoiceRef.current() });
    const recorderStatus = useRef(recorder.status);
    recorderStatus.current = recorder.status;

    const resetHold = () => {
      hold.current = null;
      tapToSend.current = false;
      setHolding(false);
      setCancelArmed(false);
    };

    const startVoice = async () => {
      const error = await recorder.start();
      if (!error) return;
      resetHold();
      toast.error(
        error === 'denied'
          ? 'Нет доступа к микрофону. Разрешите его в настройках браузера.'
          : error === 'unsupported'
            ? 'Этот браузер не умеет записывать голосовые сообщения'
            : 'Не удалось начать запись. Проверьте микрофон.',
      );
    };

    const cancelVoice = () => {
      resetHold();
      void recorder.stop(false);
    };

    const finishVoice = async () => {
      if (finishing.current) return;
      finishing.current = true;
      resetHold();
      try {
        const result = await recorder.stop(true);
        if (!result) return;
        setVoiceSending(true);
        const file = await messengerApi.uploadVoice(result.blob);
        const current = latest.current;
        void sendMessage(me, current.chat.id, threadRootId, {
          content: null,
          text: '',
          attachments: [],
          voice: {
            ...file,
            width: null,
            height: null,
            voice: {
              duration: Math.max(0.3, Math.round(result.duration * 10) / 10),
              waveform: result.waveform,
            },
          },
          replyTo: current.replyTo,
          linkPreviewUrl: null,
        });
        current.onCancelReply();
        current.onSent();
      } catch (error) {
        toast.error(getErrorMessage(error, 'Не удалось отправить голосовое сообщение'));
      } finally {
        setVoiceSending(false);
        finishing.current = false;
      }
    };
    finishVoiceRef.current = () => void finishVoice();

    const onMicPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (voiceSending || (event.pointerType === 'mouse' && event.button !== 0)) return;
      if (recorderStatus.current !== 'idle') {
        tapToSend.current = true;
        return;
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Захват указателя недоступен — запись всё равно зафиксируется по отпусканию.
      }
      hold.current = { x: event.clientX, at: Date.now() };
      setHolding(true);
      void startVoice();
    };

    const onMicPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (!hold.current) return;
      setCancelArmed(hold.current.x - event.clientX > HOLD_CANCEL_PX);
    };

    const onMicPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
      const started = hold.current;
      if (started) {
        const cancelled = started.x - event.clientX > HOLD_CANCEL_PX;
        const long = Date.now() - started.at > HOLD_SEND_MS;
        hold.current = null;
        setHolding(false);
        setCancelArmed(false);
        if (cancelled) cancelVoice();
        // Пока браузер спрашивал разрешение, запись ещё не шла — оставляем её зафиксированной.
        else if (long && recorderStatus.current === 'recording') void finishVoice();
        return;
      }
      if (tapToSend.current) {
        tapToSend.current = false;
        void finishVoice();
      }
    };

    const onMicKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (voiceSending) return;
      if (recorderStatus.current === 'idle') void startVoice();
      else void finishVoice();
    };

    // ───── Отрисовка ─────

    if (!canWrite) {
      return (
        <div className="msg-composer shrink-0 border-t px-4 pt-3 text-center text-sm text-muted-foreground">
          {chat.type === 'channel'
            ? 'В этом канале пишут только администраторы'
            : chat.type === 'project' && chat.settings.whoCanPost === 'all'
              ? 'Проект в архиве — чат доступен только для чтения'
              : 'В этом чате пишут только администраторы'}
        </div>
      );
    }

    const recording = recorder.status !== 'idle' || voiceSending;
    const uploading = items.some((item) => item.status === 'uploading');
    const hasContent = !empty || items.some((item) => item.status === 'done');
    const showMic = !editing && empty && items.length === 0 && voiceSupported();
    const locked = recorder.status !== 'idle' && !holding;

    return (
      <div className="msg-composer relative flex shrink-0 flex-col gap-1.5 border-t px-2 pt-2 md:px-3">
        {editing ? (
          <ContextBar
            icon={<Pencil aria-hidden />}
            title="Редактирование"
            text={editing.text}
            cancelLabel="Отменить редактирование"
            onCancel={onCancelEdit}
          />
        ) : (
          replyTo && (
            <ContextBar
              icon={<Reply aria-hidden />}
              title={`Ответ на: ${replyTo.authorName || 'сообщение'}`}
              text={replyTo.deleted ? 'Сообщение удалено' : replyTo.text}
              cancelLabel="Отменить ответ"
              onCancel={onCancelReply}
            />
          )
        )}
        {preview && linkUrl && !recording && (
          <LinkPreviewBar preview={preview} onRemove={() => setDismissedUrl(linkUrl)} />
        )}
        {!recording && <AttachmentTray items={items} onRemove={removeItem} onRetry={retryItem} />}

        <div className="flex items-end gap-1">
          {recording ? (
            <VoiceRecorderPanel
              status={recorder.status}
              elapsed={recorder.elapsed}
              live={recorder.live}
              holding={holding}
              cancelArmed={cancelArmed}
              sending={voiceSending}
              onCancel={cancelVoice}
            />
          ) : (
            <>
              {!editing && (
                <IconButton
                  label="Прикрепить файл"
                  disabled={items.length >= MESSENGER_LIMITS.attachmentsPerMessage}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Paperclip aria-hidden />
                </IconButton>
              )}
              <div className="msg-input min-w-0 flex-1 rounded-[20px] border bg-surface/60 transition focus-within:border-accent focus-within:bg-surface/90">
                <EditorContent editor={editor} />
                <FormatBubble editor={editor} />
              </div>
              <EmojiPicker onSelect={(emoji) => editor.chain().focus().insertContent(emoji).run()}>
                <button
                  type="button"
                  aria-label="Эмодзи"
                  title="Эмодзи"
                  className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-fill/15 hover:text-foreground [&_svg]:size-5"
                >
                  <Smile aria-hidden />
                </button>
              </EmojiPicker>
            </>
          )}

          {showMic || recording ? (
            <button
              type="button"
              aria-label={locked ? 'Отправить голосовое сообщение' : 'Записать голосовое сообщение'}
              title={locked ? 'Отправить' : 'Голосовое сообщение: нажмите или удерживайте'}
              disabled={voiceSending}
              onPointerDown={onMicPointerDown}
              onPointerMove={onMicPointerMove}
              onPointerUp={onMicPointerUp}
              onPointerCancel={() => {
                // Система перехватила жест — запись остаётся, её можно отправить кнопкой.
                hold.current = null;
                setHolding(false);
                setCancelArmed(false);
              }}
              onKeyDown={onMicKeyDown}
              onContextMenu={(event) => event.preventDefault()}
              className={cn(
                'flex size-10 shrink-0 touch-none select-none items-center justify-center rounded-full transition disabled:opacity-50 [&_svg]:size-5',
                recording
                  ? cancelArmed
                    ? 'bg-danger/20 text-danger-text'
                    : 'bg-primary text-primary-foreground shadow-glass-sm'
                  : 'text-muted-foreground hover:bg-fill/15 hover:text-foreground',
                holding && 'scale-110',
              )}
            >
              {locked || voiceSending ? <SendHorizontal aria-hidden /> : <Mic aria-hidden />}
            </button>
          ) : (
            <button
              type="button"
              aria-label={editing ? 'Сохранить' : 'Отправить'}
              title={editing ? 'Сохранить' : 'Отправить'}
              disabled={editing ? empty : !hasContent || uploading}
              // Фокус остаётся в поле: на телефоне клавиатура не закрывается.
              onMouseDown={(event) => event.preventDefault()}
              onClick={submit}
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-glass-sm transition active:scale-95 disabled:opacity-40 [&_svg]:size-5"
            >
              <SendHorizontal aria-hidden />
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={fileRules.accept}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            addFiles(files);
          }}
        />
      </div>
    );
  },
);
Composer.displayName = 'Composer';
