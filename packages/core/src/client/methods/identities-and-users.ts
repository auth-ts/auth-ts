import type { AuthUser } from "../../core/auth-database"
import type { ProviderTokenResult } from "../../endpoints/identities/$id/token"
import {
  MAX_SESSIONS,
  MAX_SESSIONS_LENGTH,
  SESSIONS_HEADER
} from "../../shared/session-transport"
import type { AuthClientInternals } from "../core/auth-client-internals"
import { AuthError } from "../lib/auth-error"
import { reviveUser } from "../lib/revive-user"

/** Input for reading a connected account's access token. */
export interface GetProviderTokenInput {
  /** The identity's `id`, from your own `identities` table. */
  id: string
}

/** `GET /identities/:id/token`, reviving `expiresAt`. */
export async function getProviderToken(
  internals: AuthClientInternals,
  input: GetProviderTokenInput
): Promise<ProviderTokenResult> {
  const result = await internals.fetchJson<
    Omit<ProviderTokenResult, "expiresAt"> & { expiresAt: string | null }
  >({
    method: "GET",
    path: `/identities/${encodeURIComponent(input.id)}/token`,
    authenticated: true
  })

  return {
    ...result,
    expiresAt: result.expiresAt ? new Date(result.expiresAt) : null
  }
}

/** `GET /users`: accounts signed in here. */
export async function listUsers(
  internals: AuthClientInternals
): Promise<AuthUser[]> {
  const { sessionStore } = internals
  if (!sessionStore)
    return (
      await internals.fetchJson<AuthUser[]>({
        method: "GET",
        path: "/users",
        authenticated: true
      })
    ).map(reviveUser)
  if (!(await sessionStore.read()).multiUser)
    throw new AuthError("notFound", 404, "Multiple accounts are not enabled.")
  // A fallback mid-request would reject it
  await internals.requireToken()
  const accounts = Object.entries((await sessionStore.read()).accounts)
  const batches: string[][] = []
  for (const [, token] of accounts) {
    const credential = encodeURIComponent(token)
    const batch = batches.at(-1)
    if (
      batch &&
      batch.length < MAX_SESSIONS &&
      [...batch, credential].join(",").length <= MAX_SESSIONS_LENGTH
    )
      batch.push(credential)
    else batches.push([credential])
  }
  const listed = await Promise.all(
    batches.map((batch) =>
      internals.fetchJson<AuthUser[]>({
        method: "GET",
        path: "/users",
        authenticated: true,
        headers: { [SESSIONS_HEADER]: batch.join(",") }
      })
    )
  )
  const users = [
    ...new Map(
      listed.flat().map((user) => [user.id, reviveUser(user)])
    ).values()
  ]
  await Promise.all(
    accounts
      .filter(([id]) => !users.some((user) => user.id === id))
      .map(([id, token]) => sessionStore.remove(id, token))
  )

  return users
}

/** Input for switching users. */
export interface SwitchUserInput {
  userId: string
}

/** `POST /users/switch`; stores the token it returns. */
export async function switchUser(
  internals: AuthClientInternals,
  input: SwitchUserInput
): Promise<AuthUser> {
  const generation = internals.tokenStore.invalidate()
  if (internals.sessionStore) {
    const stored = await internals.sessionStore.read()
    const credential = Object.hasOwn(stored.accounts, input.userId)
      ? stored.accounts[input.userId]
      : undefined
    if (!stored.multiUser || !credential)
      throw new AuthError("notFound", 404, "No such signed-in account.")
    const result = await internals.exchangeSession(credential)
    if (!result || result.user.id !== input.userId) {
      await internals.sessionStore.remove(input.userId, credential)
      throw new AuthError("notFound", 404, "No such signed-in account.")
    }
    if (result.multiUser === false)
      throw new AuthError("notFound", 404, "Multiple accounts are not enabled.")
    if (
      !(await internals.sessionStore.select(
        input.userId,
        credential,
        () => internals.tokenStore.generation() === generation
      ))
    )
      throw new Error("The account switch was superseded.")
    if (internals.tokenStore.generation() !== generation)
      throw new Error("The account switch was superseded.")
    internals.flowTokens = {}
    delete internals.passkeyVerificationChallenge
    internals.tokenStore.set(result.token)
    return reviveUser(result.user)
  }
  const result = await internals.fetchJson<{
    token: string
    user: AuthUser
  }>({
    method: "POST",
    path: "/users/switch",
    body: input,
    authenticated: true
  })
  if (internals.tokenStore.generation() !== generation)
    throw new Error("The account switch was superseded.")
  delete internals.passkeyVerificationChallenge
  internals.tokenStore.set(result.token)

  return reviveUser(result.user)
}
