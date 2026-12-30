import { Icon } from '../../app/Icon';
import { formatDateLabel } from '../../domain/calendar';
import { monthDates, shiftMonth } from './MonthCalendar';

export const weekdays = ['월', '화', '수', '목', '금', '토', '일'];

export function monthTitle(date: string) {
  return `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월`;
}

interface DateNavigatorProps {
  date: string;
  today: string;
  week: string[];
  onSelect: (date: string) => void;
}

export function DateNavigator({ date, today, week, weekView, onSelect, month, setMonth }: DateNavigatorProps & {
  weekView: boolean; month: string; setMonth: (month: string) => void;
}) {
  const days = monthDates(month);
  while (days.at(-7)?.slice(0, 7) !== month.slice(0, 7) && days.length > 28) days.splice(-7);
  return <nav className="mini-calendar" aria-label="날짜 이동">
    <div className="mini-header">
      <strong>{monthTitle(month)}</strong>
      <button className="icon-button" aria-label="작은 달력 이전 달" onClick={() => setMonth(shiftMonth(month, -1))}><Icon name="chevron-left" size={16} /></button>
      <button className="icon-button" aria-label="작은 달력 다음 달" onClick={() => setMonth(shiftMonth(month, 1))}><Icon name="chevron-right" size={16} /></button>
    </div>
    <div className="mini-days">
      {weekdays.map((day) => <span key={day}>{day}</span>)}
      {days.map((day) => <button key={day}
        className={weekView && week.includes(day) ? 'in-week' : ''}
        data-outside={day.slice(0, 7) !== month.slice(0, 7)}
        aria-label={formatDateLabel(day)} aria-current={day === today ? 'date' : undefined}
        aria-pressed={date === day} onClick={() => onSelect(day)}>
        <span>{Number(day.slice(8))}</span>
      </button>)}
    </div>
  </nav>;
}

export function WeekStrip({ date, today, week, onSelect }: DateNavigatorProps) {
  return <nav className="week-strip" aria-label="주간 날짜 이동">
    {week.map((day, i) => <button key={day} aria-label={formatDateLabel(day)}
      aria-pressed={day === date} aria-current={day === today ? 'date' : undefined} onClick={() => onSelect(day)}>
      {weekdays[i]}<span>{Number(day.slice(8))}</span>
    </button>)}
  </nav>;
}
