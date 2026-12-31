import type { Node as PmNode, Schema } from "@tiptap/pm/model";
import MarkdownIt from "markdown-it";
import { MarkdownParser, MarkdownSerializer, type MarkdownSerializerState } from "prosemirror-markdown";

// A meeting's page is stored as markdown and edited as a document. Only the blocks someone changes are written again:
// the rest keep the exact text they had, so opening a page never rewrites it and officers' agents see small changes.

const md = new MarkdownIt("default", { html: false, linkify: true });
// The page has no pictures. This way one stays as it was written.
md.disable("image");
/** Table cells can only break a line with <br>. Any other HTML is plain text. */
md.inline.ruler.before("autolink", "br", (state, silent) => {
  const found = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.pos + 8));
  if (!found) return false;
  if (!silent) state.push("hardbreak", "br", 0);
  state.pos += found[0].length;
  return true;
});

type Token = ReturnType<typeof md.parse>[number];
const TICK = /^\[([ xX])\](?:\s+|$)/;

/** Fits the parser's tokens to the editor's: paragraphs inside table cells, and "- [ ]" lists as checklists. */
function fit(tokens: Token[]): Token[] {
  const out: Token[] = [];
  const made = (from: Token, type: string, nesting: 1 | 0 | -1) => { const t = new (from.constructor as new (type: string, tag: string, nesting: number) => Token)(type, "p", nesting); t.level = from.level; return t; };
  tokens.forEach((t, i) => {
    if (/^(thead|tbody)_/.test(t.type)) return;
    const inCell = t.type === "inline" && /^t[hd]_open$/.test(tokens[i - 1]?.type ?? "");
    if (inCell) out.push(made(t, "paragraph_open", 1), t, made(t, "paragraph_close", -1));
    else out.push(t);
  });
  out.forEach((open, i) => {
    if (open.type !== "bullet_list_open") return;
    const end = out.findIndex((t, n) => n > i && t.type === "bullet_list_close" && t.level === open.level);
    const items = out.flatMap((t, n) => (n > i && n < end && t.type === "list_item_open" && t.level === open.level + 1 ? [n] : []));
    const texts = items.map((n) => (out[n + 1]?.type === "paragraph_open" ? out[n + 2]! : null));
    if (!texts.every((t) => t && TICK.test(t.content))) return;
    open.type = "task_list_open";
    out[end]!.type = "task_list_close";
    items.forEach((n, k) => {
      const text = texts[k]!, first = text.children?.[0];
      out[n]!.type = "task_item_open";
      out[n]!.meta = { checked: TICK.exec(text.content)![1] !== " " };
      if (first?.type === "text") first.content = first.content.replace(TICK, "");
      out.find((t, m) => m > n && t.type === "list_item_close" && t.level === out[n]!.level)!.type = "task_item_close";
    });
  });
  return out;
}

const parserFor = (schema: Schema, tokens: Token[]) => new MarkdownParser(schema, { parse: () => tokens } as unknown as typeof md, {
  paragraph: { block: "paragraph" },
  blockquote: { block: "blockquote" },
  heading: { block: "heading", getAttrs: (t) => ({ level: Number(t.tag.slice(1)) }) },
  bullet_list: { block: "bulletList" },
  ordered_list: { block: "orderedList", getAttrs: (t) => ({ start: Number(t.attrGet("start") ?? 1) }) },
  list_item: { block: "listItem" },
  task_list: { block: "taskList" },
  task_item: { block: "taskItem", getAttrs: (t) => t.meta },
  code_block: { block: "codeBlock", noCloseToken: true },
  fence: { block: "codeBlock", getAttrs: (t) => ({ language: t.info || null }), noCloseToken: true },
  hr: { node: "horizontalRule" },
  hardbreak: { node: "hardBreak" },
  table: { block: "table" },
  tr: { block: "tableRow" },
  th: { block: "tableHeader" },
  td: { block: "tableCell" },
  em: { mark: "italic" },
  strong: { mark: "bold" },
  s: { mark: "strike" },
  link: { mark: "link", getAttrs: (t) => ({ href: t.attrGet("href") }) },
  code_inline: { mark: "code", noCloseToken: true },
}).parse("");

/** A cell on one line, as a table needs it. */
function cellText(cell: PmNode) {
  const lines: string[] = [];
  cell.forEach((p) => lines.push(serializer.serialize(p.type.schema.topNodeType.create(null, p)).replace(/\\?\n/g, "<br>")));
  return lines.join("<br>").replace(/(?<!\\)\|/g, "\\|").replace(/^(<br>)+|(<br>)+$/g, "").trim();
}
function writeTable(state: MarkdownSerializerState, table: PmNode) {
  const rows: string[][] = [];
  table.forEach((row) => { const cells: string[] = []; row.forEach((c) => cells.push(cellText(c))); rows.push(cells); });
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  [line(rows[0]!), line(Array<string>(width).fill("---")), ...rows.slice(1).map(line)].forEach((text, i) => {
    if (i) state.ensureNewLine();
    // Not text(): the cells are escaped already.
    state.write(text);
  });
  state.closeBlock(table);
}

const wrap = (mark: string) => ({ open: mark, close: mark, mixable: true, expelEnclosingWhitespace: true });
const serializer: MarkdownSerializer = new MarkdownSerializer({
  text: (state, node) => state.text(node.text ?? ""),
  paragraph: (state, node) => { state.renderInline(node); state.closeBlock(node); },
  heading: (state, node) => { state.write(`${"#".repeat(node.attrs.level)} `); state.renderInline(node, false); state.closeBlock(node); },
  blockquote: (state, node) => state.wrapBlock("> ", null, node, () => state.renderContent(node)),
  bulletList: (state, node) => state.renderList(node, "  ", () => "- "),
  orderedList: (state, node) => {
    const start: number = node.attrs.start ?? 1, pad = String(start + node.childCount - 1).length + 2;
    state.renderList(node, " ".repeat(pad), (i) => `${start + i}. `.padEnd(pad));
  },
  listItem: (state, node) => state.renderContent(node),
  taskList: (state, node) => state.renderList(node, "  ", (i) => `- [${node.child(i).attrs.checked ? "x" : " "}] `),
  taskItem: (state, node) => state.renderContent(node),
  codeBlock: (state, node) => {
    const fence = "`".repeat(Math.max(3, ...[...node.textContent.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
    state.write(`${fence}${node.attrs.language ?? ""}\n`);
    state.text(node.textContent, false);
    state.ensureNewLine();
    state.write(fence);
    state.closeBlock(node);
  },
  horizontalRule: (state, node) => { state.write("---"); state.closeBlock(node); },
  hardBreak: (state, node, parent, index) => {
    // One at the very end of a paragraph means nothing in markdown.
    for (let i = index + 1; i < parent.childCount; i++) if (parent.child(i).type !== node.type) return state.write("\\\n");
  },
  table: writeTable,
}, {
  bold: wrap("**"), italic: wrap("*"), strike: wrap("~~"),
  code: { open: (_, mark, parent, index) => ticks(parent.child(index), " "), close: (_, mark, parent, index) => ticks(parent.child(index - 1), " ", true), escape: false },
  link: {
    // An address that is its own text stays bare, the way people type it.
    open: (_, mark, parent, index) => (isBare(mark.attrs.href, parent, index) ? "" : "["),
    close: (_, mark, parent, index) => (isBare(mark.attrs.href, parent, index - 1) ? "" : `](${String(mark.attrs.href).replace(/[()\s]/g, encodeChar)})`),
    mixable: true,
  },
}, { hardBreakNodeName: "hardBreak", /** What would turn into a tag or a symbol. */ escapeExtraCharacters: /<(?=[a-z/!?])|&(?=#?\w+;)/gi });

const encodeChar = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`;
const isBare = (href: string, parent: PmNode, index: number) => {
  const node = parent.maybeChild(index);
  return Boolean(node?.text && node.text === href && /^https?:\/\/[^\s<>*_~`[\]\\]+$/.test(href) && !/[.,;:!?]$/.test(href));
};
/** Enough backticks to hold any in the text. */
function ticks(node: PmNode, space: string, closing = false) {
  const text = node.text ?? "", longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const marks = "`".repeat(longest + 1);
  return longest ? (closing ? space + marks : marks + space) : marks;
}

/** How a block was written, and what stood between it and the one before. */
type Written = { text: string; gap: string; after: PmNode | null };
const isEmpty = (node: PmNode) => node.type.name === "paragraph" && !node.textContent.trim();
const isList = (node: PmNode | null) => /List$/.test(node?.type.name ?? "");

/** Turns a page into a document and back. Keep one for as long as the page is open: it remembers how each block was written. */
export class Page {
  private written = new WeakMap<PmNode, Written>();
  private last: PmNode | null = null;
  private tail = "\n";
  private none = "";

  constructor(private schema: Schema) {}

  /** The blocks of a page. The editor must be given these very nodes, not copies. */
  read(body: string): PmNode[] {
    const tokens = md.parse(body, {}), lines = body.split("\n");
    const spans = tokens.filter((t) => t.level === 0 && t.nesting >= 0 && t.map).map((t) => t.map!);
    const doc = parserFor(this.schema, fit(tokens));
    const blocks: PmNode[] = [];
    doc.forEach((n) => { if (spans.length || !isEmpty(n)) blocks.push(n); });
    this.written = new WeakMap();
    this.last = null;
    this.tail = "\n";
    this.none = blocks.length ? "" : body;
    if (spans.length !== blocks.length) return blocks;
    let from = 0, before: PmNode | null = null;
    blocks.forEach((node, i) => {
      const [start, end] = spans[i]!;
      let stop = end;
      while (stop > start + 1 && !lines[stop - 1]!.trim()) stop--;
      this.written.set(node, { text: lines.slice(start, stop).join("\n"), gap: lines.slice(from, start).map((l) => `${l}\n`).join(""), after: before });
      from = stop;
      before = node;
    });
    this.last = before;
    this.tail = from < lines.length ? `\n${lines.slice(from).join("\n")}` : "";
    return blocks;
  }

  /** The page as markdown. */
  write(doc: PmNode): string {
    let out = "", before: PmNode | null = null;
    doc.forEach((node) => {
      if (isEmpty(node) && !this.written.has(node)) return;
      const known = this.written.get(node);
      const text = known?.text ?? serializer.serialize(this.schema.topNodeType.create(null, node), { tightLists: true }).replace(/\n+$/, "")
        // Spaces in front would make it a block of code.
        .replace(node.type.name === "paragraph" ? /^\s+/ : /^$/, "");
      if (known && known.after === before) out += before ? `\n${known.gap}` : known.gap;
      // A new list right after another would become part of it.
      else if (before) out += isList(before) && isList(node) && before.type === node.type ? "\n\n\n" : "\n\n";
      out += text;
      before = node;
    });
    if (!before) return this.none;
    return out + (before === this.last ? this.tail : "\n");
  }
}
