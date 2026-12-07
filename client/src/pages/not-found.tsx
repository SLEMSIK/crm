import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';

export default function NotFoundPage() {
  return (
    <GlassPanel>
      <EmptyState
        className="py-20"
        icon={Compass}
        title="Страница не найдена"
        description="Возможно, ссылка устарела или в адресе опечатка."
        action={
          <Button asChild>
            <Link to="/">На главную</Link>
          </Button>
        }
      />
    </GlassPanel>
  );
}
