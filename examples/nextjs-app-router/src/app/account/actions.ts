"use server"

import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { user } from "@/lib/auth-schema"
import { db } from "@/lib/database"
import { requireSession } from "@/lib/session"

// Anyone can send a request to a Server Action, so each one checks the session itself.
export async function saveName(shownSessionId: string, formData: FormData) {
  const session = await requireSession()

  // Someone else signed in since, in another tab. This loads their page and saves nothing.
  if (session.id !== shownSessionId) redirect("/account")

  const name = String(formData.get("name") ?? "")
    .trim()
    .slice(0, 100)

  await db
    .update(user)
    .set({ name: name || null, updatedAt: new Date() })
    .where(eq(user.id, session.userId))

  revalidatePath("/account")
}
