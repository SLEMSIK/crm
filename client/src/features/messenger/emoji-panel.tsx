import data from '@emoji-mart/data';
import Picker from '@emoji-mart/react';

interface EmojiPanelProps {
  onSelect: (emoji: string) => void;
}

/** Набор эмодзи emoji-mart. Подгружается отдельным куском кода — только когда нужен. */
export default function EmojiPanel({ onSelect }: EmojiPanelProps) {
  const dark = document.documentElement.classList.contains('dark');
  return (
    <Picker
      data={data}
      locale="ru"
      theme={dark ? 'dark' : 'light'}
      previewPosition="none"
      skinTonePosition="none"
      navPosition="bottom"
      perLine={8}
      onEmojiSelect={(emoji: { native?: string }) => {
        if (emoji.native) onSelect(emoji.native);
      }}
    />
  );
}
