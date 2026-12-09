import { useFileRules } from '@/hooks/useSettings';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import {
  AtSign,
  Bold,
  Code2,
  EyeOff,
  Italic,
  Link2,
  List,
  ListOrdered,
  LoaderCircle,
  Paperclip,
  Quote,
  Smile,
  Strikethrough,
} from 'lucide-react';
import type { FileDto, RichTextInput } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip } from '@/components/ui/tooltip';
import { EmojiPicker } from '@/features/messenger/emoji-picker';
import { cn, fileUrl } from '@/lib/utils';
import { buildExtensions } from './extensions';
import { isInlineImage, uploadFiles } from './upload';

interface RichTextEditorProps {
  /** Начальное значение. Редактор неуправляемый: для сброса смените key. */
  value: RichTextInput | null;
  onChange: (value: RichTextInput | null) => void;
  placeholder?: string;
  /** Загруженные файлы, которые не встраиваются в текст (всё, кроме картинок). */
  onFiles?: (files: FileDto[]) => void;
  /** Без вложений и картинок: кнопка скрыта, вставка и перетаскивание файлов игнорируются. */
  noFiles?: boolean;
  /** Ctrl/Cmd + Enter. */
  onSubmit?: () => void;
  /** Кнопка с набором эмодзи в панели инструментов. */
  emoji?: boolean;
  /** Компактный вид для комментариев. */
  compact?: boolean;
  autoFocus?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        // Кнопки панели не должны забирать фокус и выделение у редактора.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onClick}
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground disabled:opacity-40 [&_svg]:size-4',
          active && 'bg-accent/15 text-accent-text hover:bg-accent/20 hover:text-accent-text',
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function LinkButton({ editor, active }: { editor: Editor; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');

  const apply = () => {
    const href = url.trim();
    if (!href) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else {
      const normalized = /^(https?:|mailto:|tel:)/i.test(href) ? href : `https://${href}`;
      editor.chain().focus().extendMarkRange('link').setLink({ href: normalized }).run();
    }
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setUrl(String(editor.getAttributes('link').href ?? ''));
        setOpen(next);
      }}
    >
      <Tooltip label="Ссылка">
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Ссылка"
            aria-pressed={active}
            onMouseDown={(event) => event.preventDefault()}
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground [&_svg]:size-4',
              active && 'bg-accent/15 text-accent-text',
            )}
          >
            <Link2 aria-hidden />
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="w-72">
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            apply();
          }}
        >
          <Input
            autoFocus
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com"
            aria-label="Адрес ссылки"
          />
          <div className="flex justify-end gap-2">
            {active && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  editor.chain().focus().extendMarkRange('link').unsetLink().run();
                  setOpen(false);
                }}
              >
                Убрать
              </Button>
            )}
            <Button size="sm" type="submit">
              Применить
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Редактор форматированного текста: панель инструментов, @упоминания, файлы, markdown-шорткаты. */
export function RichTextEditor({
  value,
  onChange,
  placeholder,
  onFiles,
  noFiles,
  onSubmit,
  emoji,
  compact,
  autoFocus,
  id,
  className,
  ...aria
}: RichTextEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileRules = useFileRules();
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Колбэки читаются через ref: редактор создаётся один раз.
  const handlers = useRef({ onChange, onFiles, onSubmit });
  handlers.current = { onChange, onFiles, onSubmit };
  const editorRef = useRef<Editor | null>(null);

  const extensions = useMemo(() => buildExtensions(placeholder), [placeholder]);

  const addFiles = async (files: File[]) => {
    if (files.length === 0 || noFiles) return;
    setUploading(true);
    try {
      const uploaded = await uploadFiles(files);
      const current = editorRef.current;
      const images = uploaded.filter(isInlineImage);
      const others = uploaded.filter((file) => !isInlineImage(file));
      if (current && images.length > 0) {
        current
          .chain()
          .focus()
          .insertContent(
            images.map((file) => ({
              type: 'image',
              attrs: { src: fileUrl(file.id), alt: file.originalName },
            })),
          )
          .run();
      }
      if (others.length > 0) handlers.current.onFiles?.(others);
    } finally {
      setUploading(false);
    }
  };
  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;

  const editor = useEditor({
    extensions,
    content: value?.json ?? value?.html ?? '',
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: cn('rte-content', compact ? 'rte-compact' : 'rte-full'),
        role: 'textbox',
        'aria-multiline': 'true',
        ...(id ? { id } : {}),
        ...(aria['aria-label'] ? { 'aria-label': aria['aria-label'] } : {}),
      },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          if (!handlers.current.onSubmit) return false;
          event.preventDefault();
          handlers.current.onSubmit();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length === 0) return false;
        event.preventDefault();
        void addFilesRef.current(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (files.length === 0) return false;
        event.preventDefault();
        setDragOver(false);
        void addFilesRef.current(files);
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      handlers.current.onChange(
        current.isEmpty ? null : { json: current.getJSON(), html: current.getHTML() },
      );
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      link: current.isActive('link'),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      codeBlock: current.isActive('codeBlock'),
      blockquote: current.isActive('blockquote'),
      spoiler: current.isActive('spoiler'),
    }),
  });

  return (
    <div
      className={cn(
        'rte relative rounded-md border bg-surface/60 shadow-glass-sm transition focus-within:border-accent focus-within:bg-surface/90 focus-within:ring-4 focus-within:ring-accent/20',
        dragOver && 'border-accent ring-4 ring-accent/20',
        className,
      )}
      onDragOver={(event) => {
        if (!noFiles && event.dataTransfer.types.includes('Files')) setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={() => setDragOver(false)}
    >
      <div
        role="toolbar"
        aria-label="Форматирование"
        className="scrollbar-thin flex items-center gap-0.5 overflow-x-auto border-b px-1.5 py-1"
      >
        <ToolbarButton
          label="Жирный"
          active={state.bold}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Курсив"
          active={state.italic}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Зачёркнутый"
          active={state.strike}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          <Strikethrough aria-hidden />
        </ToolbarButton>
        <LinkButton editor={editor} active={state.link} />
        <span className="mx-1 h-5 w-px shrink-0 bg-border/15" aria-hidden />
        <ToolbarButton
          label="Маркированный список"
          active={state.bulletList}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Нумерованный список"
          active={state.orderedList}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Блок кода"
          active={state.codeBlock}
          onClick={() => editor.chain().focus().toggleCodeBlock().run()}
        >
          <Code2 aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Цитата"
          active={state.blockquote}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote aria-hidden />
        </ToolbarButton>
        <ToolbarButton
          label="Спойлер"
          active={state.spoiler}
          disabled={state.spoiler}
          onClick={() => editor.chain().focus().insertSpoiler().run()}
        >
          <EyeOff aria-hidden />
        </ToolbarButton>
        <span className="mx-1 h-5 w-px shrink-0 bg-border/15" aria-hidden />
        {!noFiles && (
          <ToolbarButton
            label="Прикрепить файл"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? (
              <LoaderCircle className="animate-spin" aria-hidden />
            ) : (
              <Paperclip aria-hidden />
            )}
          </ToolbarButton>
        )}
        <ToolbarButton
          label="Упомянуть сотрудника"
          onClick={() => editor.chain().focus().insertContent('@').run()}
        >
          <AtSign aria-hidden />
        </ToolbarButton>
        {emoji && (
          <EmojiPicker
            side="bottom"
            align="start"
            onSelect={(value) => editor.chain().focus().insertContent(value).run()}
          >
            <button
              type="button"
              aria-label="Эмодзи"
              title="Эмодзи"
              onMouseDown={(event) => event.preventDefault()}
              className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground [&_svg]:size-4"
            >
              <Smile aria-hidden />
            </button>
          </EmojiPicker>
        )}
      </div>

      <EditorContent editor={editor} />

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
          void addFiles(files);
        }}
      />
    </div>
  );
}
