/**
 * Reader for the data stream that React Server Components send ("Flight").
 * Each row is `<hex id>:<payload>`. Values may point to other rows ("$1a") or
 * into them ("$1a:props:documents:3:type").
 */

export type Props = Record<string, unknown>;
export interface ReactElement {
  type: unknown;
  key: unknown;
  props: Props;
}

const COLON = 58;
const COMMA = 44;
const NEWLINE = 10;
const TEXT_ROW = 84; // "T"
// Rows that start with a byte length instead of ending at a line break.
const LENGTH_PREFIXED = new Set([..."TAOobUSsLlGgMmV"].map((c) => c.charCodeAt(0)));
const REFERENCE = /^\$[L@QW]?([0-9a-f]+)((?::.+)?)$/;
const MAX_DEPTH = 200;

export class Flight {
  #rows = new Map<string, unknown>();

  constructor(bytes: Uint8Array) {
    const decoder = new TextDecoder();
    let pos = 0;
    while (pos < bytes.length) {
      const colon = bytes.indexOf(COLON, pos);
      if (colon < 0) break;
      const id = decoder.decode(bytes.subarray(pos, colon));
      const tag = bytes[colon + 1];
      if (tag !== undefined && LENGTH_PREFIXED.has(tag)) {
        const comma = bytes.indexOf(COMMA, colon);
        const length = Number.parseInt(decoder.decode(bytes.subarray(colon + 2, comma)), 16);
        if (comma < 0 || Number.isNaN(length)) break;
        if (tag === TEXT_ROW) this.#rows.set(id, new TextRow(decoder.decode(bytes.subarray(comma + 1, comma + 1 + length))));
        pos = comma + 1 + length;
        continue;
      }
      let end = bytes.indexOf(NEWLINE, colon);
      if (end < 0) end = bytes.length;
      const payload = decoder.decode(bytes.subarray(colon + 1, end));
      pos = end + 1;
      // Upper-case tags, "#", "r" and "x" mark imports, hints, errors and streams, not data.
      if (/^[A-Z#rx]/.test(payload)) continue;
      try {
        this.#rows.set(id, JSON.parse(payload));
      } catch {
        // Not a data row.
      }
    }
  }

  get size(): number {
    return this.#rows.size;
  }

  /** Follows references and converts React's encodings (dates, big integers, escaped "$"). */
  resolve(value: unknown): unknown {
    for (let hop = 0; hop < 50; hop++) {
      if (value instanceof TextRow) return value.text;
      if (typeof value !== "string" || value[0] !== "$") return value;
      if (value[1] === "$") return value.slice(1);
      if (value[1] === "D") return value.slice(2);
      if (value[1] === "n") return value.slice(2);
      const match = REFERENCE.exec(value);
      if (!match) return undefined;
      let target: unknown = this.#rows.get(match[1]!);
      for (const step of match[2] ? match[2].slice(1).split(":") : []) target = this.#step(target, step);
      value = target;
    }
    return undefined;
  }

  #step(value: unknown, key: string): unknown {
    const parent = this.resolve(value);
    if (parent === null || typeof parent !== "object") return undefined;
    if (isRawElement(parent)) {
      const index = { type: 1, key: 2, props: 3 }[key];
      if (index) return parent[index];
    }
    return Object.hasOwn(parent, key) ? (parent as Props)[key] : undefined;
  }

  /** The value as a React element, or null. */
  element(value: unknown): ReactElement | null {
    const raw = this.resolve(value);
    if (!isRawElement(raw)) return null;
    const props = this.resolve(raw[3]);
    return { type: raw[1], key: raw[2], props: props && typeof props === "object" ? (props as Props) : {} };
  }

  /** Copies the value with all references resolved. Rendered components are left out. */
  plain(value: unknown, depth = 0): unknown {
    const resolved = this.resolve(value);
    if (resolved === null || typeof resolved !== "object") return resolved;
    if (depth > 12 || isRawElement(resolved)) return undefined;
    if (Array.isArray(resolved)) return resolved.map((item) => this.plain(item, depth + 1));
    return Object.fromEntries(Object.entries(resolved).map(([key, item]) => [key, this.plain(item, depth + 1)]));
  }

  /** All elements on the page, in stream order. */
  *elements(): Generator<ReactElement> {
    const seen = new Set<object>();
    for (const row of this.#rows.values()) yield* this.#walk(row, seen, 0, false);
  }

  /** The elements inside a value, in reading order, following references. */
  *within(value: unknown): Generator<ReactElement> {
    yield* this.#walk(value, new Set(), 0, true);
  }

  *#walk(value: unknown, seen: Set<object>, depth: number, follow: boolean): Generator<ReactElement> {
    const current = follow ? this.resolve(value) : value;
    if (current === null || typeof current !== "object" || current instanceof TextRow) return;
    if (depth > MAX_DEPTH || seen.has(current)) return;
    seen.add(current);
    if (isRawElement(current)) {
      const element = this.element(current);
      if (element) {
        yield element;
        for (const [key, item] of Object.entries(element.props)) {
          if (key !== "messages") yield* this.#walk(item, seen, depth + 1, follow);
        }
      }
      return;
    }
    for (const item of Object.values(current)) yield* this.#walk(item, seen, depth + 1, follow);
  }

  /** Visible text with line breaks for blocks and "- " for list items. */
  text(value: unknown): string {
    return this.#text(value, 0, new Set())
      .replaceAll("\u00a0", " ")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  #text(value: unknown, depth: number, open: Set<object>): string {
    const current = this.resolve(value);
    if (typeof current === "string") return current;
    if (typeof current === "number") return String(current);
    if (current === null || typeof current !== "object" || depth > MAX_DEPTH || open.has(current)) return "";
    open.add(current);
    try {
      if (!isRawElement(current)) {
        return Array.isArray(current) ? current.map((item) => this.#text(item, depth + 1, open)).join("") : "";
      }
      const element = this.element(current)!;
      if (element.type === "br") return "\n";
      if (element.type === "svg" || element.type === "script" || element.type === "style") return "";
      const inner = this.#text(element.props.children, depth + 1, open);
      if (element.type === "li") return `\n- ${inner.trim()}`;
      if (element.type === "a" && typeof element.props.href === "string" && inner.trim() && !inner.includes(element.props.href)) {
        return `${inner} (${element.props.href})`;
      }
      if (typeof element.type === "string" && /^(p|div|ul|ol|h[1-6]|blockquote|tr|table)$/.test(element.type)) return `\n${inner}\n`;
      return inner;
    } finally {
      open.delete(current);
    }
  }
}

class TextRow {
  constructor(readonly text: string) {}
}

function isRawElement(value: unknown): value is [string, unknown, unknown, unknown, ...unknown[]] {
  return Array.isArray(value) && value[0] === "$" && value.length >= 4;
}
