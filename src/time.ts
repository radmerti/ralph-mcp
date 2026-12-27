/** The portal stores times in UTC. The property and its owners use German time. */
const german = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "longOffset",
});

/** "2026-01-02T23:30:00.000Z" -> "2026-01-03T00:30:00+01:00". A value without a time is returned unchanged. */
export function germanTime(value: string): string {
  const date = new Date(value);
  if (!/T\d{2}:\d{2}/.test(value) || Number.isNaN(date.getTime())) return value;
  const part = Object.fromEntries(german.formatToParts(date).map(({ type, value: text }) => [type, text]));
  const offset = part.timeZoneName!.replace(/^GMT/, "").replace("\u2212", "-");
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}:${part.second}${offset}`;
}

export const germanDay = (value: string) => germanTime(value).slice(0, 10);
