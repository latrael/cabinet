import { useToday } from '../lib/base.ts';
import { Month } from './Month.tsx';

/** The month, and what is on the day picked in it. */
export function CalendarPanel() {
  return <Month day={useToday()} />;
}
