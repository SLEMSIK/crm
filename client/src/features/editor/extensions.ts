import type { Extensions } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import Mention from '@tiptap/extension-mention';
import Placeholder from '@tiptap/extension-placeholder';
import { ReactRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { SuggestionProps } from '@tiptap/suggestion';
import { common, createLowlight } from 'lowlight';
import type { EmployeeDto } from '@crm/shared';
import { employeesApi } from '@/api';
import { MentionList, type MentionListHandle } from './mention-list';
import { Spoiler, SpoilerContent, SpoilerSummary } from './spoiler';

const lowlight = createLowlight(common);

type MentionProps = SuggestionProps<EmployeeDto, { id: string; label: string }>;

/** Выпадающий список упоминаний живёт внутри обёртки редактора, чтобы работать в модалках. */
function mentionRenderer() {
  let renderer: ReactRenderer<MentionListHandle> | null = null;

  const place = (props: MentionProps) => {
    if (!renderer) return;
    const host = props.editor.view.dom.closest<HTMLElement>('.rte') ?? document.body;
    const rect = props.clientRect?.();
    if (!rect) return;
    const hostRect = host.getBoundingClientRect();
    const element = renderer.element;
    if (element.parentElement !== host) host.appendChild(element);
    element.style.position = 'absolute';
    element.style.zIndex = '30';
    element.style.top = `${rect.bottom - hostRect.top + 6}px`;
    element.style.left = `${Math.max(0, Math.min(rect.left - hostRect.left, hostRect.width - 256))}px`;
  };

  return {
    onStart: (props: MentionProps) => {
      renderer = new ReactRenderer(MentionList, {
        editor: props.editor,
        props: { items: props.items, command: props.command },
      });
      place(props);
    },
    onUpdate: (props: MentionProps) => {
      renderer?.updateProps({ items: props.items, command: props.command });
      place(props);
    },
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.key === 'Escape') {
        renderer?.element.remove();
        return true;
      }
      return renderer?.ref?.onKeyDown(event) ?? false;
    },
    onExit: () => {
      renderer?.element.remove();
      renderer?.destroy();
      renderer = null;
    },
  };
}

/** Набор расширений — общий для редактора и режима просмотра. */
export function buildExtensions(placeholder?: string): Extensions {
  return [
    StarterKit.configure({
      codeBlock: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4] },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    Image.configure({ inline: false, allowBase64: false }),
    Spoiler,
    SpoilerSummary,
    SpoilerContent,
    Mention.configure({
      HTMLAttributes: { class: 'rte-mention' },
      renderText: ({ node }) => `@${String(node.attrs.label ?? '')}`,
      suggestion: {
        char: '@',
        allowSpaces: false,
        items: async ({ query }) => {
          try {
            const page = await employeesApi.list({ search: query, limit: 8 });
            return page.items;
          } catch {
            return [];
          }
        },
        render: mentionRenderer,
      },
    }),
    ...(placeholder ? [Placeholder.configure({ placeholder })] : []),
  ];
}
