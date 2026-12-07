import { moscowParts, type RecurrenceInput, type RecurringRuleDto } from '@crm/shared';

export function defaultRecurrence(): RecurrenceInput {
  const today = moscowParts(new Date());
  return {
    frequency: 'weekly',
    weekDays: [today.weekday],
    monthDay: today.day,
    yearMonth: today.month,
    yearDay: today.day,
    time: '09:00',
    deadlineOffsetDays: 1,
    deadlineTime: '18:00',
    endType: 'never',
    endDate: null,
    endCount: null,
  };
}

export function recurrenceFromRule(rule: RecurringRuleDto): RecurrenceInput {
  return {
    frequency: rule.frequency,
    weekDays: rule.weekDays,
    monthDay: rule.monthDay,
    yearMonth: rule.yearMonth,
    yearDay: rule.yearDay,
    time: rule.time,
    deadlineOffsetDays: rule.deadlineOffsetDays,
    deadlineTime: rule.deadlineTime,
    endType: rule.endType,
    endDate: rule.endDate,
    endCount: rule.endCount,
  };
}

/** Проверка перед отправкой; null — всё в порядке. */
export function recurrenceError(value: RecurrenceInput): string | null {
  if (value.frequency === 'weekly' && value.weekDays.length === 0) return 'Выберите дни недели';
  if (value.endType === 'date' && !value.endDate) return 'Укажите дату окончания';
  if (value.endType === 'count' && !value.endCount) return 'Укажите число повторов';
  return null;
}
