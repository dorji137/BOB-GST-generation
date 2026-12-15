// Builds the date part of an export file name from a list of report dates (DDMMYYYY).
//  one date                      -> 15122026
//  consecutive days (15,16,17)   -> 15122026_17122026
//  not consecutive (15,17,21)    -> 15_17_21122026   (full dates if the months differ)
export function dateLabel(dates: string[]): string {
  const days = Array.from(new Set(dates.filter(d => /^\d{8}$/.test(d))))
    .map(d => ({ d, t: Date.UTC(+d.slice(4), +d.slice(2, 4) - 1, +d.slice(0, 2)) }))
    .sort((a, b) => a.t - b.t);
  if (days.length === 0) return '';
  if (days.length === 1) return days[0].d;
  const consecutive = days.every((x, i) => i === 0 || x.t - days[i - 1].t === 86400000);
  if (consecutive) return `${days[0].d}_${days[days.length - 1].d}`;
  const sameMonth = days.every(x => x.d.slice(2) === days[0].d.slice(2));
  return sameMonth ? days.map(x => x.d.slice(0, 2)).join('_') + days[0].d.slice(2) : days.map(x => x.d).join('_');
}
