import { Modal } from '@/components/ui/modal';

const ROWS = [
  {
    name: 'Личный чат',
    what: 'Переписка один на один. С каждым сотрудником — один чат; чат с собой — «Избранное» для заметок.',
    when: 'Быстрый вопрос коллеге, личные договорённости.',
    who: 'Пишут оба',
  },
  {
    name: 'Групповой чат',
    what: 'Общий чат для нескольких человек. Есть владелец и администраторы, новые участники видят историю.',
    when: 'Обсуждения отдела или рабочей группы, где высказываются все.',
    who: 'Пишут все участники',
  },
  {
    name: 'Канал',
    what: 'Лента объявлений. Остальные читают, ставят реакции и комментируют в обсуждении под постом.',
    when: 'Новости компании, приказы, регулярные сводки.',
    who: 'Пишут владелец и администраторы',
  },
  {
    name: 'Проект',
    what: 'Рабочее пространство: общий чат, задачи, встречи и файлы проекта в одном месте.',
    when: 'Работа над отдельным проектом или заказом, где нужны сроки и поручения.',
    who: 'Пишут все участники проекта',
  },
];

/** «Что выбрать?»: чем отличаются личный чат, группа, канал и проект. */
export function CompareModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Что выбрать?"
      description="Коротко о том, чем отличаются виды чатов"
      size="lg"
    >
      <div className="hidden overflow-hidden rounded-xl border md:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-fill/10 text-[13px] text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Вид</th>
              <th className="px-3 py-2 font-medium">Что это</th>
              <th className="px-3 py-2 font-medium">Когда использовать</th>
              <th className="px-3 py-2 font-medium">Кто пишет</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.name} className="border-t align-top">
                <td className="whitespace-nowrap px-3 py-2.5 font-semibold">{row.name}</td>
                <td className="px-3 py-2.5">{row.what}</td>
                <td className="px-3 py-2.5">{row.when}</td>
                <td className="px-3 py-2.5 text-muted-foreground">{row.who}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-3 md:hidden">
        {ROWS.map((row) => (
          <div key={row.name} className="rounded-xl border bg-surface/50 p-3 text-sm">
            <p className="font-semibold">{row.name}</p>
            <p className="mt-1">{row.what}</p>
            <p className="mt-1.5 text-muted-foreground">Когда: {row.when}</p>
            <p className="mt-0.5 text-muted-foreground">{row.who}</p>
          </div>
        ))}
      </div>
    </Modal>
  );
}
