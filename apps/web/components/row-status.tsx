"use client";
import { useLinkStatus } from "next/link";

/** Marks the row that was clicked while its sidebar loads. Goes inside the Link. */
export function RowStatus() {
  const { pending } = useLinkStatus();
  return <span className={pending ? "row-status pending" : "row-status"} aria-hidden="true" />;
}
