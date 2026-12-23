import { ItemNotFoundError } from "./errors"
import { generateOAuthSecret } from "./oauth"
import type { Server } from "./server"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"
import { createRelatedVerificationValues, insertRelatedVerification } from "./verification"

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

  const attempt = {
    identifier: provider,
    state,
    codeVerifier,
    redirectUrl: redirectURL,
    errorUrl: errorURL,
    createdAt: toUnixSeconds(getCurrentTimeSecondPrecision())
  }

  // A new attempt replaces the last one.
  await insertRelatedVerification(server, identityVerificationSessionId, {
    insert: "verification",
    from: {
      table: "verification",
      where: { id: identityVerificationSessionId, action: "identity_verification" }
    },
    values: {
      ...createRelatedVerificationValues(
        identityVerificationSessionId,
        "identity_verification_oauth"
      ),
      ...attempt
    },
    onConflict: [{ set: attempt }]
  })

  return { state, codeVerifier }
}

export async function getIdentityVerificationSessionOAuthAttempt(
  server: Server,
  identityVerificationSessionId: string
): Promise<IdentityVerificationOAuthAttempt> {
  const record = await server.database.findOne("verification", {
    where: { targetId: identityVerificationSessionId, action: "identity_verification_oauth" },
    select: ["identifier", "state", "codeVerifier", "redirectUrl", "errorUrl", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  return {
    provider: record.identifier!,
    state: record.state!,
    codeVerifier: record.codeVerifier!,
    redirectURL: record.redirectUrl!,
    errorURL: record.errorUrl!,
    startedAt: fromUnixSeconds(record.createdAt)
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
  const count = await server.database.delete("verification", {
    where: {
      targetId: identityVerificationSessionId,
      action: "identity_verification_oauth",
      state
    }
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}
