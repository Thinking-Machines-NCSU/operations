import type { AgendaRow } from "@operations/core";
import { parseAgenda } from "../drive/agenda";

/** A weekly plan from a club doc: its timed table is the agenda, and every other line is kept as notes. */
export function splitPlan(text: string): { agenda: AgendaRow[]; notes: string } {
  const lines = text.split("\n"), blocks: { table: boolean; lines: string[] }[] = [];
  for (const line of lines) {
    const table = line.trim().startsWith("|"), last = blocks.at(-1);
    if (last && last.table === table) last.lines.push(line);
    else blocks.push({ table, lines: [line] });
  }
  const at = blocks.findIndex((b) => b.table && parseAgenda(b.lines.join("\n")).some((r) => r.time));
  const agenda = at < 0 ? [] : parseAgenda(blocks[at]!.lines.join("\n")).map((r) => ({ time: r.time && r.end ? `${r.time}-${r.end}` : r.time, title: r.title.slice(0, 200), detail: r.detail?.slice(0, 1000) ?? null, person: null }));
  return { agenda, notes: blocks.filter((_, i) => i !== at).flatMap((b) => b.lines).join("\n").replace(/\n{3,}/g, "\n\n").trim() };
}
