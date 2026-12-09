import {
  CircleHelp,
  FolderKanban,
  FolderPlus,
  Megaphone,
  MessageCircle,
  Plus,
  Radio,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type CreateKind =
  'direct' | 'group' | 'channel' | 'project' | 'folder' | 'compare' | 'catalog';

interface Entry {
  kind: CreateKind;
  label: string;
  icon: LucideIcon;
}

const ENTRIES: Entry[] = [
  { kind: 'direct', label: 'Личный чат', icon: MessageCircle },
  { kind: 'group', label: 'Групповой чат', icon: Users },
  { kind: 'channel', label: 'Канал', icon: Megaphone },
  { kind: 'project', label: 'Проект', icon: FolderKanban },
  { kind: 'folder', label: 'Папка', icon: FolderPlus },
];

/** Кнопка «+ Создать» с меню: чаты, канал, проект, папка. */
export function CreateMenu({ onPick }: { onPick: (kind: CreateKind) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          className="border border-success/30 bg-success/15 text-success-text shadow-glass-sm backdrop-blur-xl backdrop-saturate-150 hover:bg-success/25"
        >
          <Plus aria-hidden />
          Создать
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {ENTRIES.map((entry) => (
          <DropdownMenuItem key={entry.kind} onSelect={() => onPick(entry.kind)}>
            <entry.icon aria-hidden />
            {entry.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('catalog')}>
          <Radio aria-hidden />
          Каталог каналов
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('compare')}>
          <CircleHelp aria-hidden />
          Что выбрать?
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
