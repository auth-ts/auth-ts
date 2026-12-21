import { ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { Server } from "./server"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"

export interface IdentityVerificationOAuthAttempt {
  provider: string
  state: string
  codeVerifier: string
  redirectURL: string
  errorURL: string
  startedAt: Date
}

export async function issueIdentityVerificationSessionOAuthState(
  server: Server,
  identityVerificationSessionId: string,
  provider: string,
  redirectURL: string,
  errorURL: string
): Promise<{ state: string; codeVerifier: string }> {
  const state = generateOAuthSecret()
  const codeVerifier = generateOAuthSecret()

  const result = await server.database.query(
    "UPDATE identity_verification_session SET oauth_provider = ?, oauth_state = ?, oauth_code_verifier = ?, oauth_redirect_url = ?, oauth_error_url = ?, oauth_started_at = ? WHERE id = ? RETURNING id",
    [
      provider,
      state,
      codeVerifier,
      redirectURL,
      errorURL,
      toUnixSeconds(getCurrentTimeSecondPrecision()),
      identityVerificationSessionId
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }

  return { state, codeVerifier }
}

export async function getIdentityVerificationSessionOAuthAttempt(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationOAuthAttempt> {
  const row = await server.database.queryOne(
    "SELECT oauth_provider, oauth_state, oauth_code_verifier, oauth_redirect_url, oauth_error_url, oauth_started_at FROM identity_verification_session WHERE id = ? AND oauth_state IS NOT NULL",
    [identityVerificationSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  return {
    provider: row.string(0),
    state: row.string(1),
    codeVerifier: row.string(2),
    redirectURL: row.string(3),
    errorURL: row.string(4),
    startedAt: fromUnixSeconds(row.number(5))
  }
}

export function isIdentityVerificationOAuthAttemptExpired(
  attempt: IdentityVerificationOAuthAttempt
): boolean {
  return Date.now() - attempt.startedAt.getTime() >= 10 * 60 * 1000
}

export async function consumeIdentityVerificationSessionOAuthState(
  server: Server,
  identityVerificationSessionId: string,
  state: string
): Promise<void> {
  const result = await server.database.query(
    "UPDATE identity_verification_session SET oauth_provider = NULL, oauth_state = NULL, oauth_code_verifier = NULL, oauth_redirect_url = NULL, oauth_error_url = NULL, oauth_started_at = NULL WHERE id = ? AND oauth_state = ? RETURNING id",
    [identityVerificationSessionId, state]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
