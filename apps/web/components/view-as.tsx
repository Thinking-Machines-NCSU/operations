"use client";
import type { ClubRole } from "@operations/core";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { BASE_PATH } from "@/lib/paths";
import { ROLE_LABELS } from "./roles";
import { VIEW_AS } from "./view-as-cookie";

function useViewAs() {
  const router = useRouter();
  const [busy, start] = useTransition();
  const change = (role: string) => {
    document.cookie = `${VIEW_AS}=${role}; path=${BASE_PATH}; samesite=lax${role ? "" : "; max-age=0"}`;
    start(() => router.refresh());
  };
  return { busy, change };
}

/** In an admin's menu: see the app the way an officer with this role does. */
export function ViewAsPicker({ role }: { role: ClubRole | null }) {
  const { busy, change } = useViewAs();
  return (
    <label className="view-as">
      View as
      <select value={role ?? ""} disabled={busy} onChange={(e) => change(e.target.value)}>
        <option value="">Yourself</option>
        {Object.entries(ROLE_LABELS).filter(([id]) => id !== "president").map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
  );
}

/** In the top bar while previewing, so it isn't forgotten. Goes back to the admin's own view. */
export function ViewAsChip({ role }: { role: ClubRole }) {
  const { busy, change } = useViewAs();
  return (
    <button type="button" className="view-as-chip" disabled={busy} onClick={() => change("")} aria-label={`Viewing as ${ROLE_LABELS[role]}. Back to your view`}>
      As {ROLE_LABELS[role]} <span aria-hidden="true">×</span>
    </button>
  );
}
