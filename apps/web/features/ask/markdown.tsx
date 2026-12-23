import { Fragment, type ReactNode } from "react";

/**
 * The little Markdown Scentinel writes: paragraphs, lists, short headings, bold, italic and code.
 * It builds elements, never HTML, and shows a link as its words, so an answer cannot carry markup
 * or send anyone anywhere.
 */
const INLINE = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`|!?\[([^\]]+)\]\([^)]*\)/g;

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > from) parts.push(text.slice(from, match.index));
    const [, bold, italic, code, link] = match;
    parts.push(bold ? <strong key={match.index}>{bold}</strong> : italic ? <em key={match.index}>{italic}</em> : code ? <code key={match.index}>{code}</code> : link);
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

type Block = { kind: "p" | "h" | "ul" | "ol"; lines: string[] };

function blocks(text: string): Block[] {
  const found: Block[] = [];
  let open: Block | null = null;
  for (const line of text.split("\n")) {
    if (!line.trim()) { open = null; continue; }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d{1,2}[.)]\s+(.*)$/.exec(line);
    const kind: Block["kind"] = heading ? "h" : bullet ? "ul" : numbered ? "ol" : "p";
    const content = (heading ?? bullet ?? numbered)?.[1] ?? line.trim();
    if (!open || open.kind !== kind || kind === "h") {
      open = { kind, lines: [] };
      found.push(open);
    }
    open.lines.push(content);
  }
  return found;
}

/** While an answer streams, its last bold may not be closed yet; leave the stars out. */
function settle(text: string): string {
  const stars = text.match(/\*\*/g)?.length ?? 0;
  return stars % 2 ? text.replace(/\*\*(?=[^*]*$)/, "") : text;
}

export function Markdown({ text }: { text: string }) {
  return blocks(settle(text)).map((block, index) => {
    if (block.kind === "h") return <p key={index}><strong>{inline(block.lines[0])}</strong></p>;
    if (block.kind === "p") return <p key={index}>{block.lines.map((line, row) => <Fragment key={row}>{row ? <br /> : null}{inline(line)}</Fragment>)}</p>;
    const List = block.kind;
    return <List key={index}>{block.lines.map((line, row) => <li key={row}>{inline(line)}</li>)}</List>;
  });
}

/** The same answer as plain words, for copying. */
export function plainText(text: string): string {
  return text.replace(INLINE, (_, bold, italic, code, link) => bold ?? italic ?? code ?? link).replace(/^#{1,6}\s+/gm, "").trim();
}
