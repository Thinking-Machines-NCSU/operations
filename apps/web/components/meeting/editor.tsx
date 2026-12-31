"use client";
import type { Editor as Tiptap } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { extensions } from "./extensions";
import { Page } from "./markdown";

export type EditorHandle = { /** Shows another version of the page. Undo still works. */ show: (body: string) => void; focus: () => void };

type Choice = { name: string; words: string; hint: string; run: (e: Tiptap) => void };
const CHOICES: Choice[] = [
  { name: "Heading", words: "heading title h2 section", hint: "##", run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { name: "Small heading", words: "small heading h3 subheading", hint: "###", run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { name: "Bulleted list", words: "bulleted list ul", hint: "-", run: (e) => e.chain().focus().toggleBulletList().run() },
  { name: "Numbered list", words: "numbered list ol", hint: "1.", run: (e) => e.chain().focus().toggleOrderedList().run() },
  { name: "Checklist", words: "checklist todo task", hint: "[ ]", run: (e) => e.chain().focus().toggleTaskList().run() },
  { name: "Table", words: "table agenda grid", hint: "", run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { name: "Quote", words: "quote", hint: ">", run: (e) => e.chain().focus().toggleBlockquote().run() },
  { name: "Line", words: "line divider rule", hint: "---", run: (e) => e.chain().focus().setHorizontalRule().run() },
];

/** What's floating over the page, and where: the "/" menu, or a bar for the selected text or the table. */
type Float = { kind: "slash"; left: number; top: number; from: number; find: string } | { kind: "text" | "table"; left: number; top: number };

function floatFor(editor: Tiptap, box: HTMLElement): Float | null {
  const { selection } = editor.state, { $from, empty } = selection;
  if (!editor.isFocused || !(selection instanceof TextSelection)) return null;
  const edge = box.getBoundingClientRect();
  const at = (pos: number, side: "top" | "bottom") => { const c = editor.view.coordsAtPos(pos); return { left: Math.max(0, Math.min(c.left - edge.left, edge.width - 230)), top: c[side] - edge.top }; };
  if (!empty) return editor.isActive("codeBlock") ? null : { kind: "text", ...at(selection.from, "top"), left: Math.max(0, Math.min(at(selection.from, "top").left, edge.width - 300)) };
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
  const typed = !editor.isActive("table") && $from.parent.type.name === "paragraph" ? /(?:^|\s)\/([a-z ]{0,16})$/i.exec(before) : null;
  if (typed) return { kind: "slash", ...at($from.pos, "bottom"), from: $from.pos - typed[1]!.length - 1, find: typed[1]!.toLowerCase() };
  if (editor.isActive("table")) {
    const table = (editor.view.domAtPos($from.pos).node as Node).parentElement?.closest("table") ?? (editor.view.domAtPos($from.pos).node as HTMLElement).closest?.("table");
    if (table) return { kind: "table", left: 0, top: table.getBoundingClientRect().top - edge.top };
  }
  return null;
}

/** Opened near the bottom, it would run off the screen. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

const B = ({ label, on, act, children }: { label: string; on?: boolean; act: () => void; children: React.ReactNode }) => (
  // Pressing it must not take the caret out of the page.
  <button type="button" aria-label={label} title={label} aria-pressed={on} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={act}>{children}</button>
);

function LinkField({ editor, onDone }: { editor: Tiptap; onDone: () => void }) {
  const [href, setHref] = useState<string>(editor.getAttributes("link").href ?? "");
  const save = () => {
    const to = href.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!to) chain.unsetLink().run();
    else chain.setLink({ href: /^[a-z][a-z\d+.-]*:/i.test(to) ? to : `https://${to}` }).run();
    onDone();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); save(); }
    if (e.key === "Escape") { e.preventDefault(); onDone(); editor.commands.focus(); }
  };
  return <span className="mp-link"><input autoFocus type="url" aria-label="Link address" placeholder="Paste a link" value={href} onChange={(e) => setHref(e.target.value)} onKeyDown={onKey} /><button type="button" onClick={save}>{href.trim() ? "Link" : "Remove"}</button></span>;
}

/** The page as a document. Tells `onChange` its markdown whenever it changes. */
export default function Editor({ body, onChange, onEscape, ref }: { body: string; onChange: (body: string) => void; onEscape: () => void; ref: Ref<EditorHandle> }) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<Page | null>(null);
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; });
  const [float, setFloat] = useState<Float | null>(null);
  const [picked, setPicked] = useState(0);
  const [linking, setLinking] = useState(false);
  /** Escape puts the "/" menu away until the next "/". */
  const dismissed = useRef<number | null>(null);

  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: { attributes: { class: "mp-doc", role: "textbox", "aria-multiline": "true", "aria-label": "Page" } },
    onCreate: ({ editor }) => { page.current = new Page(editor.schema); show(editor, body, false); },
    onTransaction: ({ editor, transaction }) => {
      // onBlur decides: going into the link field isn't leaving.
      if (transaction.getMeta("blur")) return;
      const next = box.current && floatFor(editor, box.current);
      if (next?.kind !== "slash") dismissed.current = null;
      setFloat(next?.kind === "slash" && dismissed.current === next.from ? null : next ?? null);
      if (next?.kind !== "text") setLinking(false);
      if (transaction.docChanged) setPicked(0);
      if (transaction.docChanged && !transaction.getMeta("shown") && page.current) changed.current(page.current.write(editor.state.doc));
    },
    onBlur: ({ event }) => { if (!box.current?.contains(event.relatedTarget as Node)) setFloat(null); },
    onFocus: ({ editor }) => { if (box.current) setFloat(floatFor(editor, box.current)); },
  });

  /** Puts the page's own nodes in, so it still knows how each was written. */
  const show = (e: Tiptap, text: string, undoable: boolean) => {
    const nodes = page.current!.read(text);
    const tr = e.state.tr.replaceWith(0, e.state.doc.content.size, nodes.length ? nodes : e.schema.nodes.paragraph!.create());
    e.view.dispatch(tr.setMeta("shown", true).setMeta("addToHistory", undoable));
  };
  useImperativeHandle(ref, () => ({
    show: (text) => { if (editor && page.current) show(editor, text, true); },
    focus: () => editor?.commands.focus("end"),
  }));

  const found = float?.kind === "slash" ? CHOICES.filter((c) => c.words.includes(float.find.trim())) : [];
  const pick = (choice: Choice) => {
    if (!editor || float?.kind !== "slash") return;
    editor.chain().focus().deleteRange({ from: float.from, to: editor.state.selection.from }).run();
    choice.run(editor);
  };
  const onKeys = (e: KeyboardEvent) => {
    // The editor would keep this one to itself.
    if (e.key === "Escape" && float?.kind !== "slash" && (e.target as Element).closest(".mp-doc")) { e.preventDefault(); e.stopPropagation(); return onEscape(); }
    if (float?.kind !== "slash" || !found.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setPicked((picked + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
    else if (e.key === "Enter" || e.key === "Tab") pick(found[picked]!);
    else if (e.key === "Escape") { dismissed.current = float.from; setFloat(null); } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  if (!editor) return null;
  const chain = () => editor.chain().focus();
  return (
    <div className="mp-editor" ref={box} onKeyDownCapture={onKeys}>
      <EditorContent editor={editor} />
      {float?.kind === "slash" && found.length > 0 && (
        <div className="mp-float mp-slash" ref={intoView} style={{ left: float.left, top: float.top }} role="listbox" aria-label="Add">
          {found.map((c, i) => <button key={c.name} type="button" role="option" aria-selected={i === picked} onPointerEnter={() => setPicked(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}>{c.name}<span>{c.hint}</span></button>)}
        </div>
      )}
      {float?.kind === "text" && (
        <div className="mp-float mp-tools" style={{ left: float.left, top: float.top }} role="toolbar" aria-label="Text">
          {linking ? <LinkField editor={editor} onDone={() => setLinking(false)} /> : (
            <>
              <B label="Bold" on={editor.isActive("bold")} act={() => chain().toggleBold().run()}><strong>B</strong></B>
              <B label="Italic" on={editor.isActive("italic")} act={() => chain().toggleItalic().run()}><em>I</em></B>
              <B label="Cross out" on={editor.isActive("strike")} act={() => chain().toggleStrike().run()}><s>S</s></B>
              <B label="Link" on={editor.isActive("link")} act={() => setLinking(true)}>Link</B>
              {!editor.isActive("table") && <B label="Heading" on={editor.isActive("heading")} act={() => chain().toggleHeading({ level: 2 }).run()}>Heading</B>}
              {!editor.isActive("table") && <B label="Bulleted list" on={editor.isActive("bulletList")} act={() => chain().toggleBulletList().run()}>List</B>}
            </>
          )}
        </div>
      )}
      {float?.kind === "table" && (
        <div className="mp-float mp-tools" style={{ right: 0, top: float.top }} role="toolbar" aria-label="Table">
          <B label="Add a row" act={() => chain().addRowAfter().run()}>+ Row</B>
          <B label="Add a column" act={() => chain().addColumnAfter().run()}>+ Column</B>
          <B label="Delete this row" act={() => chain().deleteRow().run()}>− Row</B>
          <B label="Delete this column" act={() => chain().deleteColumn().run()}>− Column</B>
          <B label="Delete the table" act={() => chain().deleteTable().run()}>Delete</B>
        </div>
      )}
    </div>
  );
}
