import { Node, mergeAttributes } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    spoiler: {
      /** Вставляет сворачиваемый блок с заголовком. */
      insertSpoiler: () => ReturnType;
    };
  }
}

/** Заголовок спойлера: одна строка текста. */
export const SpoilerSummary = Node.create({
  name: 'spoilerSummary',
  content: 'text*',
  marks: '',
  defining: true,
  selectable: false,
  isolating: true,

  parseHTML() {
    return [{ tag: 'summary' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['summary', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      // Enter в заголовке не делит его, а переводит курсор в содержимое.
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const position = $from.after() + 2;
        return editor
          .chain()
          .command(({ tr }) => {
            tr.setSelection(TextSelection.near(tr.doc.resolve(position)));
            return true;
          })
          .run();
      },
    };
  },
});

export const SpoilerContent = Node.create({
  name: 'spoilerContent',
  content: 'block+',
  defining: true,
  selectable: false,

  parseHTML() {
    return [{ tag: 'div[data-type="spoiler-content"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'spoiler-content' }), 0];
  },
});

/**
 * Спойлер — сворачиваемый блок с заголовком. В HTML сохраняется как
 * <details data-type="spoiler"><summary>…</summary><div data-type="spoiler-content">…</div></details>,
 * в редакторе рисуется своим node view с кнопкой сворачивания.
 */
export const Spoiler = Node.create({
  name: 'spoiler',
  group: 'block',
  content: 'spoilerSummary spoilerContent',
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: 'details[data-type="spoiler"]' }, { tag: 'details' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['details', mergeAttributes(HTMLAttributes, { 'data-type': 'spoiler' }), 0];
  },

  addNodeView() {
    return ({ editor }) => {
      const dom = document.createElement('div');
      dom.className = 'rte-spoiler';
      // При редактировании блок раскрыт, при просмотре — свёрнут.
      dom.dataset.open = editor.isEditable ? 'true' : 'false';

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'rte-spoiler-toggle';
      toggle.contentEditable = 'false';
      const sync = () => {
        const open = dom.dataset.open === 'true';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Свернуть спойлер' : 'Развернуть спойлер');
      };
      const flip = () => {
        dom.dataset.open = dom.dataset.open === 'true' ? 'false' : 'true';
        sync();
      };
      toggle.addEventListener('mousedown', (event) => event.preventDefault());
      toggle.addEventListener('click', flip);
      sync();

      const contentDOM = document.createElement('div');
      contentDOM.className = 'rte-spoiler-body';
      // В режиме просмотра заголовок тоже сворачивает/разворачивает блок.
      contentDOM.addEventListener('click', (event) => {
        if (editor.isEditable) return;
        if (event.target instanceof Element && event.target.closest('summary')) flip();
      });

      dom.append(toggle, contentDOM);

      return {
        dom,
        contentDOM,
        ignoreMutation: (mutation) =>
          mutation.type === 'attributes' && (mutation.target === dom || mutation.target === toggle),
      };
    };
  },

  addCommands() {
    return {
      insertSpoiler:
        () =>
        ({ chain }) =>
          chain()
            .insertContent({
              type: this.name,
              content: [
                { type: 'spoilerSummary', content: [{ type: 'text', text: 'Спойлер' }] },
                { type: 'spoilerContent', content: [{ type: 'paragraph' }] },
              ],
            })
            .run(),
    };
  },
});
