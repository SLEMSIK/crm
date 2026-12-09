import { forwardRef, useEffect, useImperativeHandle, useState, type MutableRefObject } from 'react';
import { Extension, type Extensions } from '@tiptap/core';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import { ReactRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { SuggestionProps } from '@tiptap/suggestion';
import { AtSign } from 'lucide-react';
import { fullName, type ChatUser } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

/** Кого можно упомянуть: участник чата или все сразу (user === null). */
export interface MentionItem {
  id: string;
  label: string;
  user: ChatUser | null;
}

/** id упоминания «@все» — по нему сервер понимает, что уведомить нужно всех участников. */
export const MENTION_ALL_ID = 'all';

interface ListHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

interface ListProps {
  items: MentionItem[];
  command: (item: { id: string; label: string }) => void;
}

// Список упоминаний нужен только этому набору расширений, отдельный файл ему ни к чему.
// eslint-disable-next-line react-refresh/only-export-components
const ComposerMentionList = forwardRef<ListHandle, ListProps>(({ items, command }, ref) => {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [items]);

  const select = (index: number) => {
    const item = items[index];
    if (item) command({ id: item.id, label: item.label });
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      if (items.length === 0) return false;
      if (event.key === 'ArrowDown') {
        setActive((value) => (value + 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowUp') {
        setActive((value) => (value - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        select(active);
        return true;
      }
      return false;
    },
  }));

  return (
    <div
      role="listbox"
      aria-label="Кого упомянуть"
      className="glass-strong scrollbar-thin max-h-64 w-64 overflow-y-auto rounded-xl p-1 text-foreground shadow-glass"
    >
      {items.length === 0 ? (
        <p className="px-3 py-2 text-[13px] text-muted-foreground">Никого не нашли</p>
      ) : (
        items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === active}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition',
              index === active ? 'bg-accent/15' : 'hover:bg-fill/15',
            )}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActive(index)}
            onClick={() => select(index)}
          >
            {item.user ? (
              <Avatar user={item.user} size="xs" />
            ) : (
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent-text">
                <AtSign className="size-3.5" aria-hidden />
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {item.user ? fullName(item.user) : 'все'}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {item.user ? item.user.position : 'Уведомить всех участников'}
              </span>
            </span>
          </button>
        ))
      )}
    </div>
  );
});
ComposerMentionList.displayName = 'ComposerMentionList';

type MentionProps = SuggestionProps<MentionItem, { id: string; label: string }>;

/** Список упоминаний открывается вверх над полем ввода: поле прижато к низу окна. */
function mentionRenderer(open: MutableRefObject<boolean>) {
  return () => {
    let renderer: ReactRenderer<ListHandle> | null = null;

    const place = (props: MentionProps) => {
      if (!renderer) return;
      const host = props.editor.view.dom.closest<HTMLElement>('.msg-composer') ?? document.body;
      const rect = props.clientRect?.();
      if (!rect) return;
      const hostRect = host.getBoundingClientRect();
      const element = renderer.element;
      if (element.parentElement !== host) host.appendChild(element);
      element.style.position = 'absolute';
      element.style.zIndex = '30';
      element.style.top = 'auto';
      element.style.bottom = `${hostRect.bottom - rect.top + 6}px`;
      element.style.left = `${Math.max(4, Math.min(rect.left - hostRect.left, hostRect.width - 260))}px`;
    };

    const close = () => {
      open.current = false;
      renderer?.element.remove();
    };

    return {
      onStart: (props: MentionProps) => {
        open.current = true;
        renderer = new ReactRenderer(ComposerMentionList, {
          editor: props.editor,
          props: { items: props.items, command: props.command },
        });
        place(props);
      },
      onUpdate: (props: MentionProps) => {
        open.current = true;
        renderer?.updateProps({ items: props.items, command: props.command });
        place(props);
      },
      onKeyDown: ({ event }: { event: KeyboardEvent }) => {
        if (event.key === 'Escape') {
          close();
          return true;
        }
        if (!open.current) return false;
        return renderer?.ref?.onKeyDown(event) ?? false;
      },
      onExit: () => {
        close();
        renderer?.destroy();
        renderer = null;
      },
    };
  };
}

export interface ComposerKeys {
  /** Enter без модификаторов. true — событие поглощено. */
  onEnter: () => boolean;
  /** Ctrl/Cmd + Enter — отправка всегда. */
  onSubmit: () => boolean;
  onArrowUp: () => boolean;
  onEscape: () => boolean;
}

interface BuildOptions {
  placeholder: string;
  /** Подходящие под запрос участники; читается при каждом вводе после «@». */
  getItems: (query: string) => MentionItem[];
  /** Открыт ли список упоминаний: пока открыт, Enter выбирает из списка, а не отправляет. */
  mentionOpen: MutableRefObject<boolean>;
  keys: MutableRefObject<ComposerKeys>;
}

/** Компактный набор расширений поля ввода: без заголовков, картинок и спойлеров. */
export function buildComposerExtensions({
  placeholder,
  getItems,
  mentionOpen,
  keys,
}: BuildOptions): Extensions {
  const guarded = (run: () => boolean) => () => (mentionOpen.current ? false : run());
  return [
    // Раньше остальных: Enter отправляет сообщение, а не переводит строку.
    Extension.create({
      name: 'composerKeys',
      priority: 1000,
      addKeyboardShortcuts() {
        return {
          Enter: guarded(() => keys.current.onEnter()),
          'Mod-Enter': guarded(() => keys.current.onSubmit()),
          ArrowUp: guarded(() => keys.current.onArrowUp()),
          Escape: guarded(() => keys.current.onEscape()),
        };
      },
    }),
    StarterKit.configure({
      heading: false,
      horizontalRule: false,
      underline: false,
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
    Mention.configure({
      HTMLAttributes: { class: 'rte-mention' },
      renderText: ({ node }) => `@${String(node.attrs.label ?? '')}`,
      suggestion: {
        char: '@',
        allowSpaces: false,
        items: ({ query }) => getItems(query),
        render: mentionRenderer(mentionOpen),
      },
    }),
    Placeholder.configure({ placeholder }),
  ];
}
