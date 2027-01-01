import { useQuery } from '@tanstack/react-query';
import { dayQuery } from '../lib/base.ts';

/** A day's note, to read and write in place: on its own page and on Home. It is only made once something is typed. */
export function DayNote({ day, placeholder = 'Write today’s note' }: { day: string; placeholder?: string }) {
  const note = useQuery(dayQuery(day)).data?.note;
  return <p className={note ? '' : 'ui-muted'}>{note?.excerpt ?? placeholder}</p>;
}
