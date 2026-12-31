import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";

/** Everything a page can hold. It's what markdown can say, so nothing is lost when it's saved. */
export const extensions = [
  // Markdown has no underline.
  StarterKit.configure({ underline: false, trailingNode: false, link: { openOnClick: true, defaultProtocol: "https", HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" } } }),
  TaskList, TaskItem.configure({ nested: true }),
  // A cell is one line of markdown, so it holds text and no lists.
  Table.configure({ resizable: false, renderWrapper: true }), TableRow, TableHeader.extend({ content: "paragraph+" }), TableCell.extend({ content: "paragraph+" }),
  Placeholder.configure({ placeholder: ({ node }) => (node.type.name === "heading" ? "Heading" : "Write, or type / for headings, lists and tables") }),
];
