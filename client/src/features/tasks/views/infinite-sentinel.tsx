import { useEffect, useRef } from 'react';
import { LoaderCircle } from 'lucide-react';

interface InfiniteSentinelProps {
  hasMore: boolean;
  loading: boolean;
  onReach: () => void;
}

/** Невидимый маркер в конце списка: когда он показывается на экране, грузится следующая страница. */
export function InfiniteSentinel({ hasMore, loading, onReach }: InfiniteSentinelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onReachRef = useRef(onReach);
  onReachRef.current = onReach;

  useEffect(() => {
    const node = ref.current;
    if (!node || !hasMore || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onReachRef.current();
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading]);

  if (!hasMore) return null;
  return (
    <div ref={ref} className="flex justify-center py-2" aria-hidden={!loading}>
      {loading && (
        <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Загрузка" />
      )}
    </div>
  );
}
