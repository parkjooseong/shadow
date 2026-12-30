import { useState, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProvider, useApp } from '../../app/AppContext';
import type { CalendarEvent } from '../../domain/types';
import { createInitialState, STORAGE_KEY } from '../../services/storage';
import { DataPanel } from './DataPanel';

vi.mock('../../app/SidePanel', () => ({ SidePanel: ({ children }: { children: ReactNode }) => <section role="dialog">{children}</section> }));

const localEvent: CalendarEvent = {
  id: 'local', title: 'Recent local edit', typeId: 'online', date: '2026-09-07', startMinute: 900, endMinute: 960,
  shadow: { preparationMinutes: 0, outboundTravelMinutes: 0, returnTravelMinutes: 0, recoveryMinutes: 0 },
  cost: { transportWon: 0, mealWon: 0 }, createdAt: '2026-09-07T00:00:00.000Z', updatedAt: '2026-09-07T00:00:00.000Z',
};
const backup = JSON.stringify({ ...createInitialState(), events: [{ ...localEvent, id: 'backup', title: 'Imported backup' }] });
const ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:external\r\nDTSTART:20260907T090000\r\nDTEND:20260907T100000\r\nSUMMARY:Imported ICS\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n';

function Harness() {
  const { state, dispatch, storagePending } = useApp();
  const [open, setOpen] = useState(true);
  return <>
    <output aria-label="titles">{state.events.map((event) => event.title).join(',')}</output>
    <output aria-label="pending">{String(storagePending)}</output>
    <button onClick={() => dispatch({ type: 'event/save', event: localEvent })}>Local edit</button>
    {open && <DataPanel onClose={() => setOpen(false)} />}
  </>;
}

function deferredFile(name: string) {
  let resolve!: (text: string) => void;
  const text = vi.fn(() => new Promise<string>((done) => { resolve = done; }));
  const file = new File(['placeholder'], name);
  Object.defineProperty(file, 'text', { value: text });
  return { file, text, resolve: (content: string) => resolve(content) };
}

async function mount() {
  render(<AppProvider><Harness /></AppProvider>);
  await waitFor(() => expect(screen.getByLabelText('pending')).toHaveTextContent('false'));
}

beforeEach(() => { localStorage.clear(); vi.spyOn(window, 'confirm').mockReturnValue(true); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('asynchronous calendar imports', () => {
  it.each(['backup', 'ics'] as const)('discards a pending %s file after closing the panel without changing newer data', async (kind) => {
    await mount();
    const pending = deferredFile(kind === 'backup' ? 'backup.json' : 'calendar.ics');
    fireEvent.change(screen.getByLabelText(kind === 'backup' ? 'JSON 백업 복원' : 'ICS 가져오기'), { target: { files: [pending.file] } });
    expect(screen.getByLabelText('JSON 백업 복원')).toBeDisabled();
    expect(screen.getByLabelText('ICS 가져오기')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '백업 패널 닫기' }));
    fireEvent.click(screen.getByText('Local edit'));
    await act(async () => pending.resolve(kind === 'backup' ? backup : ics));
    await waitFor(() => expect(screen.getByLabelText('pending')).toHaveTextContent('false'));
    expect(window.confirm).not.toHaveBeenCalled();
    expect(screen.getByLabelText('titles')).toHaveTextContent('Recent local edit');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).events).toEqual([localEvent]);
  });

  it.each(['backup', 'ics'] as const)('rejects a pending %s when the calendar changed while the panel stayed open', async (kind) => {
    await mount();
    const pending = deferredFile('calendar');
    fireEvent.change(screen.getByLabelText(kind === 'backup' ? 'JSON 백업 복원' : 'ICS 가져오기'), { target: { files: [pending.file] } });
    fireEvent.click(screen.getByText('Local edit'));
    await act(async () => pending.resolve(kind === 'backup' ? backup : ics));
    expect(screen.getByRole('alert')).toHaveTextContent('캘린더가 변경되어 가져오기를 중단');
    expect(screen.queryByText(/백업을 복원했습니다|개를 가져왔습니다/)).not.toBeInTheDocument();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(screen.getByLabelText('titles')).toHaveTextContent('Recent local edit');
    expect(screen.getByLabelText('JSON 백업 복원')).toBeEnabled();
  });

  it('allows only one file read at a time and imports it after explicit consent', async () => {
    await mount();
    const first = deferredFile('first.ics');
    const second = deferredFile('second.json');
    fireEvent.change(screen.getByLabelText('ICS 가져오기'), { target: { files: [first.file] } });
    fireEvent.change(screen.getByLabelText('JSON 백업 복원'), { target: { files: [second.file] } });
    expect(first.text).toHaveBeenCalledTimes(1);
    expect(second.text).not.toHaveBeenCalled();
    await act(async () => first.resolve(ics));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('dialog')).getByRole('status')).toHaveTextContent('일정 1개를 가져왔습니다');
    expect(screen.getByLabelText('titles')).toHaveTextContent('Imported ICS');
    expect(screen.getByLabelText('ICS 가져오기')).toBeEnabled();
  });

  it('reports rejected persistence protection instead of falsely reporting import success', async () => {
    await mount();
    const pending = deferredFile('backup.json');
    fireEvent.change(screen.getByLabelText('JSON 백업 복원'), { target: { files: [pending.file] } });
    localStorage.setItem(STORAGE_KEY, '{external corruption');
    fireEvent(window, new StorageEvent('storage', { key: STORAGE_KEY }));
    await act(async () => pending.resolve(backup));
    expect(screen.getByRole('alert')).toHaveTextContent('백업을 적용하지 못했습니다');
    expect(screen.queryByText('백업을 복원했습니다.')).not.toBeInTheDocument();
    expect(localStorage.getItem(STORAGE_KEY)).toBe('{external corruption');
    expect(screen.getByLabelText('titles')).toBeEmptyDOMElement();
  });
});
