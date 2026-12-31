"use server";
import { startSignIn } from "@/lib/sign-in";

export async function signInWithGitHub() { await startSignIn("github"); }
export async function signInWithDiscord() { await startSignIn("discord"); }
