export function FullScreenLoader() {
  return (
    <div className="flex min-h-dvh items-center justify-center" role="status" aria-label="Загрузка">
      <span className="size-8 animate-spin rounded-full border-[3px] border-fill/30 border-t-accent" />
    </div>
  );
}
