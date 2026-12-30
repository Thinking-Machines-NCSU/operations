"use client";
import { useEffect } from "react";
import { keepGoing } from "@/app/test/actions";

/** Continues a paused run while its page is open. */
export function KeepGoing({ id }: { id: string }) {
  useEffect(() => void keepGoing(id).catch(() => {}), [id]);
  return null;
}
