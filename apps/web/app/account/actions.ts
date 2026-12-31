"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireOfficer } from "@/lib/auth";
import { ASKED_COOKIE, BASE_PATH } from "@/lib/paths";
import { startSignIn } from "@/lib/sign-in";

export async function connectGitHub() { await requireOfficer(); await startSignIn("github", { joining: true }); }
export async function connectDiscord() { await requireOfficer(); await startSignIn("discord", { joining: true }); }

/** Doesn't ask again in this browser. The account page still has the button. */
export async function skip() {
  await requireOfficer();
  (await cookies()).set(ASKED_COOKIE, "1", { path: BASE_PATH, maxAge: 365 * 24 * 3600, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  redirect("/");
}
