/** Lower case, with German letters written out: "Tür", "TÜR" and "Tuer" are all "tuer". */
function spellOut(value: string): string {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/** Also drops the "e" of written-out umlauts, for texts that spell "Gebäude" as "Gebaude". */
const simplify = (spelledOut: string) => spelledOut.replace(/([aou])e/g, "$1");

/** Removes a German plural or case ending, so that "Verträge" also finds "Vertrag". */
const stem = (spelledOut: string) => spelledOut.replace(/(?<=^\p{L}{4,})(?:e[ns]?|(?<=[lr])n|(?<!s)s)$/u, "");

/** True if every word of the query occurs in one of the fields, in any German spelling. */
export function matches(query: string | undefined, fields: (string | null | undefined)[]): boolean {
  if (!query?.trim()) return true;
  const text = spellOut(fields.filter(Boolean).join("\n"));
  const simple = simplify(text);
  return spellOut(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => {
      const root = stem(word);
      if (text.includes(root)) return true;
      // Short words would match by accident: "Tür" is not meant to find "Reparatur".
      const simpleRoot = simplify(root);
      return simpleRoot.length >= 4 && simple.includes(simpleRoot);
    });
}

const STATUS_WORDS: Record<string, string> = {
  offen: "OPEN",
  "in bearbeitung": "IN_PROGRESS",
  "wartet auf dienstleister": "WAITING_FOR_PARTNER",
  erledigt: "DONE",
  geschlossen: "DONE",
  abgeschlossen: "DONE",
};

/** Accepts the portal's status codes and the usual German words, with or without an ending ("offene"). */
export function ticketStatus(value: string): string {
  const word = value.trim().toLowerCase();
  return STATUS_WORDS[word] ?? STATUS_WORDS[word.replace(/e[nrs]?$/, "")] ?? word.toUpperCase().replace(/[\s-]+/g, "_");
}

export function paginate<T>(items: T[], offset: number, limit: number) {
  const page = items.slice(offset, offset + limit);
  const next = offset + page.length;
  return { total: items.length, offset, items: page, ...(next < items.length ? { nextOffset: next } : {}) };
}
