// Date formatting shared by every page. Pure.

/**
 * Cabinet's short date: day and short month in the browser's locale ("2 Jun" in en-GB,
 * "Jun 2" in en-US), with the year only when it is not this year.
 */
export function shortDate(iso: string | undefined, now = Date.now()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
}
