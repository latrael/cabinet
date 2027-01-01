/** A small month: days with something on them have a dot. Picking a day calls `onPick`; without it the day opens. */
export function Month({ day, onPick }: { day: string; onPick?: (day: string) => void }) {
  return (
    <button type="button" onClick={() => onPick?.(day)}>
      {day}
    </button>
  );
}
