import {
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  type LucideIcon,
} from 'lucide-react';
import { PREVIEWABLE_MIMES, fileExtension, type FileDto } from '@crm/shared';

export function fileIcon(name: string): LucideIcon {
  const extension = fileExtension(name);
  if (['jpg', 'jpeg', 'png', 'webp', 'heic'].includes(extension)) return FileImage;
  if (['xls', 'xlsx'].includes(extension)) return FileSpreadsheet;
  if (['pdf', 'doc', 'docx'].includes(extension)) return FileText;
  return FileIcon;
}

export const isPreviewable = (file: FileDto) => PREVIEWABLE_MIMES.includes(file.mime);
