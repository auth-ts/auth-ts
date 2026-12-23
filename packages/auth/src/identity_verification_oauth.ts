import { ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { Server } from "./server"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { insertRelatedVerification } from "./verification"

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

  // A new attempt replaces the last one.
  await insertRelatedVerification(server, identityVerificationSessionId, {
    statement: `INSERT INTO verification (id, action, target_id, user_id, session_id, identifier, state, code_verifier, redirect_url, error_url, created_at, expires_at)
SELECT ?, 'identity_verification_oauth', id, user_id, session_id, ?, ?, ?, ?, ?, ?, expires_at FROM verification
WHERE id = ? AND action = 'identity_verification'
ON CONFLICT (id) DO UPDATE SET identifier = excluded.identifier, state = excluded.state, code_verifier = excluded.code_verifier, redirect_url = excluded.redirect_url, error_url = excluded.error_url, created_at = excluded.created_at
RETURNING id`,
    params: [
      `${identityVerificationSessionId}_identity_verification_oauth`,
      provider,
      state,
      codeVerifier,
      redirectURL,
      errorURL,
      toUnixSeconds(getCurrentTimeSecondPrecision()),
      identityVerificationSessionId
    ]
  })

  return { state, codeVerifier }
}

export async function getIdentityVerificationSessionOAuthAttempt(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationOAuthAttempt> {
  const row = await server.database.queryOne(
    "SELECT identifier, state, code_verifier, redirect_url, error_url, created_at FROM verification WHERE target_id = ? AND action = 'identity_verification_oauth'",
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
    "DELETE FROM verification WHERE target_id = ? AND action = 'identity_verification_oauth' AND state = ? RETURNING id",
    [identityVerificationSessionId, state]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}
