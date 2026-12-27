/** Lower case and without accents, so that "tur" also finds "Tür". */
export function normalize(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ß", "ss").toLowerCase();
}

/** True if every word of the query occurs in one of the fields. */
export function matches(query: string | undefined, fields: (string | null | undefined)[]): boolean {
  if (!query?.trim()) return true;
  const haystack = normalize(fields.filter(Boolean).join("\n"));
  return normalize(query).split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

export function paginate<T>(items: T[], offset: number, limit: number) {
  const page = items.slice(offset, offset + limit);
  const next = offset + page.length;
  return { total: items.length, offset, items: page, ...(next < items.length ? { nextOffset: next } : {}) };
}
