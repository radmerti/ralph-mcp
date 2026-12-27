import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import { UserFacingError } from "./errors.js";

export type FileKind = "pdf" | "jpeg" | "png" | "html" | "text" | "other";

/** The portal often reports a generic type, so the content decides. */
export function detectKind(bytes: Uint8Array, contentType?: string | null): FileKind {
  const head = Buffer.from(bytes.subarray(0, 1024));
  if (head.includes("%PDF-")) return "pdf";
  if (head[0] === 0xff && head[1] === 0xd8) return "jpeg";
  if (head.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  if (head.length > 0 && !head.includes(0)) return contentType?.startsWith("text/html") ? "html" : "text";
  return "other";
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß",
  euro: "€", sect: "§", ndash: "–", mdash: "—", bdquo: "„", ldquo: "“", rdquo: "”", hellip: "…",
};

/** UTF-8, or the older Windows encoding that some German text files still use. */
export function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Plain text of the simple HTML the portal makes from Office files. Table cells are separated by tabs. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi, "")
    .replace(/\s+/g, " ")
    .replace(/<\/t[dh]\s*>/gi, "\t")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\b[^>]*>|<\/(p|div|tr|table|h[1-6]|ul|ol)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (all, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? all;
      const code = decimal ? Number(decimal) : Number.parseInt(hex!, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface PdfText {
  pageCount: number;
  pages: { page: number; text: string }[];
}

export async function readPdf(bytes: Uint8Array, from: number, to: number): Promise<PdfText> {
  const task = getDocument({
    data: bytes.slice(),
    verbosity: VerbosityLevel.ERRORS,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
  });
  try {
    const pdf = await task.promise;
    if (from > pdf.numPages) throw new UserFacingError(`The document has only ${pdf.numPages} pages.`);
    const pages: PdfText["pages"] = [];
    for (let number = from; number <= Math.min(to, pdf.numPages); number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
      pages.push({ page: number, text: text.normalize("NFC").replaceAll("\u00ad", "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() });
      page.cleanup();
    }
    return { pageCount: pdf.numPages, pages };
  } catch (error) {
    if (error instanceof UserFacingError) throw error;
    throw new UserFacingError("The PDF could not be read. It may be damaged or password-protected. Use download_document instead.");
  } finally {
    await task.destroy();
  }
}

/** Saves into one fixed folder and never overwrites an existing file. */
export async function saveFile(directory: string, fileName: string, bytes: Uint8Array): Promise<string> {
  const safe = safeFileName(fileName);
  const { name, ext } = path.parse(safe);
  await mkdir(directory, { recursive: true });
  for (let copy = 0; copy < 1000; copy++) {
    const target = path.join(directory, copy === 0 ? safe : `${name} (${copy})${ext}`);
    try {
      await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
      return target;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new UserFacingError("There are too many copies of this file in the download folder.");
}

export function safeFileName(value: string): string {
  const cleaned = value
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069/\\:*?"<>|]/g, "_")
    .replace(/^[.\s]+/, "")
    .trim();
  const ext = /\.[a-z0-9]{1,5}$/i.exec(cleaned)?.[0] ?? "";
  const name = cleaned.slice(0, cleaned.length - ext.length) || "document";
  return name.slice(0, 150) + ext;
}
