import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../../app/Icon';
import { weekdays } from './DateNavigator';
import { useApp } from '../../app/AppContext';
import { addDays, dateToDayNumber, formatDateLabel, formatMinutes, formatTime, segmentLabels, toAbsoluteMinute } from '../../domain/calendar';
import { previewEventConflicts } from '../../domain/conflictPreview';
import { expandEvents } from '../../domain/recurrence';
import type { CalendarEvent, EventType } from '../../domain/types';
import { DAY_MINUTES, eventColors, HOUR_HEIGHT, layoutDay, MIN_EVENT_HEIGHT, snapStartMinute, summarizeVisibleConflicts } from './layout';

interface CalendarProps {
  days: string[];
  hourHeight?: number;
  onDay: (date: string) => void;
  events: CalendarEvent[];
  /** Unfiltered stored events, including recurrence masters outside the current view. */
  conflictEvents?: CalendarEvent[];
  readOnly?: boolean;
  eventTypes: EventType[];
  onSelect: (event: CalendarEvent) => void;
  onCreate: (date: string, start?: number) => void;
  selectedDate?: string;
  onClearFilters?: () => void;
}

interface DragSession {
  event: CalendarEvent;
  pointerId: number;
  startX: number;
  startY: number;
  grabOffset: number;
  grabbedDate: string;
  active: boolean;
}

function seoulTime() {
  const now = new Date(Date.now() + 9 * 3600_000);
  return { date: now.toISOString().slice(0, 10), minute: now.getUTCHours() * 60 + now.getUTCMinutes() };
}

export function Calendar({ days, events, conflictEvents = events, eventTypes, readOnly = false, onSelect, onCreate, selectedDate = days[0], onClearFilters, hourHeight = HOUR_HEIGHT, onDay }: CalendarProps) {
  const { dispatch, storageBlocked } = useApp();
  const minuteHeight = hourHeight / 60;
  const columns = { gridTemplateColumns: `var(--rail-width) repeat(${days.length}, minmax(0, 1fr))` };
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(seoulTime);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(seoulTime()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const sessionRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);
  const [preview, setPreview] = useState<CalendarEvent | null>(null);
  const eventsWithPreview = useMemo(() => events.map((event) => preview?.id === event.id ? preview : event), [events, preview]);
  const conflictCalculation = useMemo(() => {
    try {
      return { events: expandEvents(conflictEvents, days[0], days.at(-1)!), error: '' };
    } catch (cause) {
      return { events: [], error: cause instanceof Error ? cause.message : '충돌을 계산하지 못했습니다.' };
    }
  }, [days, conflictEvents]);
  const previewId = preview?.id;
  const conflictSummary = useMemo(() => summarizeVisibleConflicts(conflictCalculation.events.filter((event) => event.id !== previewId), days), [conflictCalculation.events, days, previewId]);
  const conflictIds = new Set(conflictSummary.conflictIds);
  const dragPreview = useMemo(() => preview ? previewEventConflicts(preview, conflictEvents) : undefined, [preview, conflictEvents]);
  if (preview) {
    for (const conflict of dragPreview?.conflicts ?? []) {
      conflictIds.add(conflict.eventId);
      conflictIds.add(conflict.otherEventId);
    }
  }
  const today = now.date;
  const periodStart = days[0];
  const dayCount = days.length;
  const firstMinute = events.find((item) => item.date >= periodStart && !item.allDay)?.startMinute ?? 480;
  const hasEvents = events.length > 0;
  const lastGrid = useRef<{ periodStart: string; dayCount: number; hasEvents: boolean; hourHeight: number; centerHour: number }>(null);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const previous = lastGrid.current;
    const half = scroll.clientHeight / 2;
    if (!previous || previous.periodStart !== periodStart || previous.dayCount !== dayCount || previous.hasEvents !== hasEvents) {
      const firstHour = firstMinute / 60;
      const start = Math.min(firstHour, Math.max(8, firstHour - half / hourHeight));
      scroll.scrollTop = Math.max(0, start * hourHeight - 24);
    } else if (previous.hourHeight !== hourHeight) {
      scroll.scrollTop = previous.centerHour * hourHeight - half;
    }
    lastGrid.current = { periodStart, dayCount, hasEvents, hourHeight, centerHour: (scroll.scrollTop + half) / hourHeight };
  }, [periodStart, dayCount, hasEvents, firstMinute, hourHeight]);

  useEffect(() => {
    const resolvePointer = (pointer: PointerEvent): CalendarEvent | null => {
      const session = sessionRef.current;
      const grid = gridRef.current;
      if (!session || session.pointerId !== pointer.pointerId || !grid) return null;
      if (!session.active && Math.hypot(pointer.clientX - session.startX, pointer.clientY - session.startY) < 5) return null;
      session.active = true;
      suppressClickRef.current = true;
      const columns = [...grid.querySelectorAll<HTMLElement>('[data-calendar-date]')];
      const column = columns.find((item) => pointer.clientX < item.getBoundingClientRect().right) ?? columns.at(-1);
      if (!column) return null;
      if (session.event.allDay || (session.event.endDate && session.event.endDate !== session.event.date)) {
        const dayDelta = dateToDayNumber(column.dataset.calendarDate!) - dateToDayNumber(session.grabbedDate);
        return { ...session.event, date: addDays(session.event.date, dayDelta), endDate: session.event.endDate ? addDays(session.event.endDate, dayDelta) : undefined };
      }
      const rawMinute = (pointer.clientY - grid.getBoundingClientRect().top - session.grabOffset) / minuteHeight;
      const duration = session.event.endMinute - session.event.startMinute;
      const startMinute = snapStartMinute(rawMinute, duration);
      return { ...session.event, date: column.dataset.calendarDate!, endDate: undefined, startMinute, endMinute: startMinute + duration };
    };
    const move = (pointer: PointerEvent) => {
      const next = resolvePointer(pointer);
      if (next) setPreview(next);
    };
    const finish = (pointer: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== pointer.pointerId) return;
      const next = resolvePointer(pointer);
      sessionRef.current = null;
      setPreview(null);
      if (next && (next.date !== session.event.date || next.startMinute !== session.event.startMinute)) {
        dispatch({ type: 'event/save', event: { ...next, updatedAt: new Date().toISOString() } });
      }
    };
    const cancel = () => {
      if (sessionRef.current?.active) suppressClickRef.current = true;
      sessionRef.current = null;
      setPreview(null);
    };
    const cancelPointer = (pointer: PointerEvent) => {
      if (pointer.pointerId === sessionRef.current?.pointerId) cancel();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && sessionRef.current) {
        event.preventDefault();
        cancel();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancelPointer);
    window.addEventListener('keydown', keydown);
    window.addEventListener('blur', cancel);
    return () => {
      sessionRef.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancelPointer);
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('blur', cancel);
    };
  }, [dispatch, minuteHeight]);

  const begin = (pointer: ReactPointerEvent<HTMLButtonElement>, event: CalendarEvent, date: string) => {
    if (readOnly || storageBlocked || pointer.button !== 0 || !pointer.isPrimary || sessionRef.current || !gridRef.current) return;
    suppressClickRef.current = false;
    sessionRef.current = {
      event,
      pointerId: pointer.pointerId,
      startX: pointer.clientX,
      startY: pointer.clientY,
      grabOffset: pointer.clientY - gridRef.current.getBoundingClientRect().top - event.startMinute * minuteHeight,
      grabbedDate: date,
      active: false,
    };
  };

  return <>
    {days.length > 1 && <div className="calendar-week-header" style={columns}>
      <span className="timezone">KST</span>
      {days.map((date, index) => <button key={date} data-selected={date === selectedDate}
        className="day-header" aria-current={date === today ? 'date' : undefined}
        title={`${formatDateLabel(date)} 일간으로 전환`}
        onClick={() => onDay(date)}>
        <span>{weekdays[index]}</span><strong>{Number(date.slice(8))}</strong>
      </button>)}
    </div>}
    <div className="calendar-drag-region">
      <div className={`drag-status${preview ? ' is-active' : ''}`} role="status" aria-live="polite" aria-atomic="true">
        {preview ? `${formatTime(preview.startMinute)} — ${formatTime(preview.endMinute)} · ${dragPreview?.error ? `충돌 확인을 완료하지 못했습니다: ${dragPreview.error}` : dragPreview?.conflicts.length ? `그림자가 ${dragPreview.truncated ? '최소 ' : ''}${formatMinutes(dragPreview.conflicts.reduce((total, conflict) => total + conflict.overlapMinutes, 0))} 겹칩니다. 숨긴 일정도 확인합니다. 저장은 가능합니다.` : '그림자가 함께 이동 중입니다. 숨긴 일정도 확인합니다.'} Escape 키로 취소` : ''}
      </div>
      <div ref={scrollRef} className="calendar-scroll" role="region" tabIndex={0} aria-label="시간표 · 위아래로 스크롤하여 0시부터 24시까지 확인"
        onScroll={({ currentTarget }) => {
          if (lastGrid.current) lastGrid.current.centerHour = (currentTarget.scrollTop + currentTarget.clientHeight / 2) / hourHeight;
        }}>
        <div ref={gridRef} className={`calendar-grid${dayCount > 1 ? ' week-grid' : ''}`} style={{ ...columns, '--hour-height': `${hourHeight}px` } as CSSProperties}>
          <div className="time-rail" aria-hidden="true" style={{ height: DAY_MINUTES * minuteHeight }}>{Array.from({ length: 25 }, (_, hour) => <span key={hour} style={{ top: hour * hourHeight, transform: hour === 0 ? 'none' : hour === 24 ? 'translateY(-100%)' : 'translateY(-50%)' }}>{String(hour).padStart(2, '0')}:00</span>)}</div>
          {days.map((date) => {
            const dayStart = toAbsoluteMinute(date, 0);
            return <div className={`calendar-day${date === today && days.length > 1 ? ' today' : ''}`} data-calendar-date={date} key={date}
              style={{ height: DAY_MINUTES * minuteHeight }}
              onDoubleClick={(click) => {
                if (readOnly || storageBlocked) return;
                const offset = click.clientY - click.currentTarget.getBoundingClientRect().top;
                const quarter = Math.floor(offset / (hourHeight / 4));
                onCreate(date, Math.min(DAY_MINUTES - 15, Math.max(0, quarter * 15)));
              }}>
              {date === today && hasEvents && <div className="now-line" style={{ top: now.minute * minuteHeight }} aria-hidden="true" />}
              {layoutDay(eventsWithPreview, date, hourHeight).flatMap(({ event, segments, lane, laneCount }) => segments.map((segment) => {
                const type = eventTypes.find((item) => item.id === event.typeId);
                const top = Math.max(segment.start, dayStart) - dayStart;
                const minutes = Math.min(segment.end, dayStart + DAY_MINUTES) - Math.max(segment.start, dayStart);
                const isCore = segment.kind === 'event';
                const conflict = conflictIds.has(event.id);
                const color = type?.color ?? '#b8a6ff';
                const style = {
                  top: top * minuteHeight,
                  height: Math.min((DAY_MINUTES - top) * minuteHeight, Math.max(minutes * minuteHeight, isCore ? MIN_EVENT_HEIGHT : 2)),
                  left: `calc(${lane / laneCount * 100}% + var(--event-inset))`,
                  width: `calc(${100 / laneCount}% - 2 * var(--event-inset))`,
                  right: 'auto',
                  ...eventColors(color),
                } as CSSProperties;
                if (!isCore) return <div key={`${event.id}-${segment.kind}`} className={`shadow-segment ${segment.kind} ${conflict ? 'has-conflict' : ''}`} style={style} title={`${event.title} · ${segmentLabels[segment.kind]} ${formatMinutes(minutes)}`}>{minutes * minuteHeight >= 16 && <span>{segmentLabels[segment.kind]} · {formatMinutes(minutes)}</span>}</div>;
                return <button
                  key={`${event.id}-event`}
                  data-short={minutes * minuteHeight < 42}
                  className={`event-block ${conflict ? 'has-conflict' : ''} ${preview?.id === event.id ? 'is-dragging' : ''}`}
                  style={style}
                  title={`${event.title} · ${event.allDay ? '종일' : formatTime(event.startMinute) + ' – ' + formatTime(event.endMinute)}`}
                  onPointerDown={(pointer) => begin(pointer, event, date)}
                  onDoubleClick={(pointer) => pointer.stopPropagation()}
                  onClick={(pointer) => {
                    if (suppressClickRef.current && pointer.detail !== 0) return;
                    onSelect(event);
                  }}
                  aria-label={`${event.title}, ${event.allDay ? '종일' : `${formatTime(event.startMinute)}부터 ${formatTime(event.endMinute)}까지`}.${event.endDate ? ` ${event.endDate}까지.` : ''}${conflict ? ' 다른 일정과 충돌.' : ''}${readOnly ? ' 읽기 전용' : ' Enter 키로 편집'}`}
                >
                  <strong>{conflict && <Icon name="alert-triangle" size={13} />}{event.title}{event.sourceId ? ' ↻' : ''}</strong><span>{event.allDay ? '종일' : `${formatTime(event.startMinute)} — ${formatTime(event.endMinute)}`}{event.endDate ? ` · ${event.endDate.slice(5)}까지` : ''}</span>
                </button>;
              }))}
            </div>;
          })}
        </div>
      </div>
      {!events.length && <div className="empty-calendar">
        <div>
          {onClearFilters ? <>
            <h2>조건에 맞는 일정이 없습니다</h2>
            <button className="text-button" onClick={onClearFilters}>검색과 필터 지우기</button>
          </> : <>
            <img src="/empty-calendar.svg" width="140" height="106" alt="" />
            <h2>등록된 일정이 없습니다</h2>
            {!readOnly && !storageBlocked && <>
              <p>준비와 이동, 회복 시간까지 함께 표시해요.</p>
              <button className="button ghost" onClick={() => onCreate(selectedDate)}>
                <Icon name="plus" size={17} />{conflictEvents.length ? '일정 추가' : '첫 일정 만들기'}
              </button>
            </>}
          </>}
        </div>
      </div>}
    </div>
    {conflictSummary.overlapMinutes > 0 && !preview && <div className="conflict-summary" role="status"><strong>겹치는 실제 시간이 있습니다.</strong><span>선택한 날짜에서 일정 쌍 기준 {formatMinutes(conflictSummary.overlapMinutes)}이 겹칩니다. 검색·유형 필터로 숨긴 일정도 포함합니다. 일정은 그대로 유지됩니다.</span></div>}
    {conflictCalculation.error && <p className="form-error" role="status">충돌 확인을 완료하지 못했습니다: {conflictCalculation.error}</p>}
  </>;
}
