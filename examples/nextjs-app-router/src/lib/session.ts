import "server-only"
import { InvalidSessionTokenError } from "@auth-ts/auth"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { connection } from "next/server"
import { cache } from "react"
import { auth } from "./auth"

// Pages and Server Actions only get the headers of a request, so this makes one from them. The name of
// the cookie depends on HTTPS, which auth.ts knows from its origin, or else from X-Forwarded-Proto.
async function getRequest() {
  // Checking a session needs the current time, which Next.js refuses while it prerenders.
  await connection()
  const origin = process.env.APP_ORIGIN ?? "http://localhost:3000"
  return new Request(origin, { headers: await headers() })
}

// While a page renders, cache() shares the result, so several components only check it once.
export const getSession = cache(async () => {
  try {
    const { session } = await auth.validateRequestSessionToken(await getRequest())
    return session
  } catch (error) {
    if (error instanceof InvalidSessionTokenError) return null
    throw error
  }
})

export async function requireSession() {
  const session = await getSession()
  if (session === null) redirect("/sign-in")
  return session
}

export const requireUser = cache(async () => {
  const session = await requireSession()
  return await auth.getUser(session.userId)
})
