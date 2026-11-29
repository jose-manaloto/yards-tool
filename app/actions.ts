"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getViewer, signInAs, signOut } from "@/lib/session";
import { AccessDeniedError, changeRating, RatingChangeError } from "@/lib/calibration";
import type { Role } from "@/lib/authz";

export async function signInAction(formData: FormData) {
  const personId = String(formData.get("personId") ?? "");
  const role = String(formData.get("role") ?? "MEMBER") as Role;
  await signInAs(personId, role === "PEOPLE_ADMIN" ? "PEOPLE_ADMIN" : "MEMBER");
  redirect("/");
}

export async function signOutAction() {
  await signOut();
  redirect("/sign-in");
}

export type ChangeRatingState = { error?: string; ok?: string };

/**
 * Apply a rating change. Returns a message rather than throwing, so a refused
 * change is explained in the form instead of becoming an error page.
 */
export async function changeRatingAction(
  _prev: ChangeRatingState,
  formData: FormData,
): Promise<ChangeRatingState> {
  const viewer = await getViewer();
  if (!viewer) return { error: "You are not signed in." };

  const ratingId = String(formData.get("ratingId") ?? "");
  const toLevelId = String(formData.get("toLevelId") ?? "");
  const reason = String(formData.get("reason") ?? "");
  const teamId = String(formData.get("teamId") ?? "");

  try {
    const result = await changeRating({ viewer, ratingId, toLevelId, reason });
    revalidatePath("/");
    if (teamId) revalidatePath(`/team/${teamId}`);
    return { ok: `Moved from ${result.from} to ${result.to}.` };
  } catch (err) {
    if (err instanceof RatingChangeError || err instanceof AccessDeniedError) {
      return { error: err.message };
    }
    console.error("Rating change failed.", err);
    return { error: "That change could not be saved." };
  }
}
