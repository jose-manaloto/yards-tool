"use server";

import { redirect } from "next/navigation";
import { signInAs, signOut } from "@/lib/session";
import type { Role } from "@/lib/authz";

export async function signInAction(formData: FormData) {
  const personId = String(formData.get("personId") ?? "");
  const role = String(formData.get("role") ?? "MEMBER") as Role;
  await signInAs(personId, role === "HR_ADMIN" ? "HR_ADMIN" : "MEMBER");
  redirect("/");
}

export async function signOutAction() {
  await signOut();
  redirect("/sign-in");
}
