import { useEffect, useMemo, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import type { RichTextDto } from '@crm/shared';
import { cn } from '@/lib/utils';
import { buildExtensions } from './extensions';

interface RichTextViewProps {
  value: RichTextDto | null;
  className?: string;
}

function contentOf(value: RichTextDto | null): JSONContent | string {
  if (!value) return '';
  if (value.json && typeof value.json === 'object') return value.json as JSONContent;
  return value.html;
}

/** Просмотр форматированного текста: тот же Tiptap в режиме «только чтение». */
export function RichTextView({ value, className }: RichTextViewProps) {
  const extensions = useMemo(() => buildExtensions(), []);
  const editor = useEditor({
    extensions,
    editable: false,
    content: contentOf(value),
    editorProps: { attributes: { class: 'rte-content rte-view' } },
  });

  const signature = JSON.stringify(value?.json ?? value?.html ?? '');
  const applied = useRef(signature);
  useEffect(() => {
    if (applied.current === signature) return;
    applied.current = signature;
    editor.commands.setContent(contentOf(value));
    // value учитывается через signature
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, signature]);

  return <EditorContent editor={editor} className={cn('min-w-0', className)} />;
}
