import { constantTimeCompare, constantTimeCompareStrings } from "./crypto";
import { isConstraintError, toBytes } from "./database";
import { generateEmailAddressVerificationCode } from "./email_address_verification";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import type { IdentityVerificationSession } from "./identity_verification";
import {
  createIdentityVerificationSession,
  identityVerificationSessionVerifyingActionEmailAddressUpdate,
} from "./identity_verification";
import { generateItemId } from "./random";
import type { Server } from "./server";
import { generateSessionSecret, getCookie, hashSessionSecret, parseSessionToken } from "./session";
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time";

export interface EmailAddressUpdateSession {
  id: string;
  authSessionId: string;
  secretHash: Uint8Array;
  identityVerified: boolean;
  newEmailAddress: string | null;
  newEmailAddressVerificationCode: string | null;
  createdAt: Date;
}

export function compareEmailAddressUpdateSessionSecretAgainstHash(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  secret: Uint8Array,
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), emailAddressUpdateSession.secretHash);
}

export function compareEmailAddressUpdateSessionNewEmailAddressVerificationCode(
  emailAddressUpdateSession: EmailAddressUpdateSession,
  newEmailAddressVerificationCode: string,
): boolean {
  if (emailAddressUpdateSession.newEmailAddressVerificationCode === null) {
    return false;
  }
  return constantTimeCompareStrings(
    newEmailAddressVerificationCode,
    emailAddressUpdateSession.newEmailAddressVerificationCode,
  );
}

export async function createEmailAddressUpdateSession(
  server: Server,
  authSessionId: string,
): Promise<[EmailAddressUpdateSession, Uint8Array, IdentityVerificationSession, Uint8Array]> {
  const now = getCurrentTimeSecondPrecision();

  const emailAddressUpdateSessionSecret = generateSessionSecret();
  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(emailAddressUpdateSessionSecret),
    identityVerified: false,
    newEmailAddress: null,
    newEmailAddressVerificationCode: null,
    createdAt: now,
  };

  const [
    identityVerificationSession,
    identityVerificationSessionSecret,
    identityVerificationSessionStatement,
  ] = createIdentityVerificationSession(
    server,
    authSessionId,
    identityVerificationSessionVerifyingActionEmailAddressUpdate,
    emailAddressUpdateSession.id,
  );

  try {
    await server.database.batch([
      server.database
        .prepare(
          "INSERT INTO email_address_update_session (id, authSessionId, secretHash, createdAt) VALUES (?, ?, ?, ?)",
        )
        .bind(
          emailAddressUpdateSession.id,
          emailAddressUpdateSession.authSessionId,
          emailAddressUpdateSession.secretHash,
          toUnixSeconds(emailAddressUpdateSession.createdAt),
        ),
      identityVerificationSessionStatement,
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemNotFoundError();
    }
    throw new Error(`failed to insert into email_address_update_session table: ${String(error)}`);
  }

  return [
    emailAddressUpdateSession,
    emailAddressUpdateSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret,
  ];
}

export async function getEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string,
): Promise<EmailAddressUpdateSession> {
  const { results } = await server.database
    .prepare(
      "SELECT authSessionId, secretHash, identityVerified, newEmailAddress, newEmailAddressVerificationCode, createdAt FROM email_address_update_session WHERE id = ?",
    )
    .bind(emailAddressUpdateSessionId)
    .all();
  const row = results[0];
  if (row === undefined) {
    throw new ItemNotFoundError();
  }
  const emailAddressUpdateSession: EmailAddressUpdateSession = {
    id: emailAddressUpdateSessionId,
    authSessionId: row.authSessionId as string,
    secretHash: toBytes(row.secretHash),
    identityVerified: row.identityVerified === 1,
    newEmailAddress: (row.newEmailAddress as string | null) ?? null,
    newEmailAddressVerificationCode: (row.newEmailAddressVerificationCode as string | null) ?? null,
    createdAt: fromUnixSeconds(row.createdAt as number),
  };

  if (Date.now() - emailAddressUpdateSession.createdAt.getTime() >= 60 * 60 * 1000) {
    throw new ItemNotFoundError();
  }

  return emailAddressUpdateSession;
}

export class InvalidEmailAddressUpdateSessionTokenError extends Error {
  constructor() {
    super("invalid email address update session token");
  }
}

export async function validateEmailAddressUpdateSessionToken(
  server: Server,
  emailAddressUpdateSessionToken: string,
): Promise<EmailAddressUpdateSession> {
  let emailAddressUpdateSessionId: string;
  let emailAddressUpdateSessionSecret: Uint8Array;
  try {
    [emailAddressUpdateSessionId, emailAddressUpdateSessionSecret] = parseSessionToken(
      emailAddressUpdateSessionToken,
    );
  } catch {
    throw new InvalidEmailAddressUpdateSessionTokenError();
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession;
  try {
    emailAddressUpdateSession = await getEmailAddressUpdateSession(
      server,
      emailAddressUpdateSessionId,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidEmailAddressUpdateSessionTokenError();
    }
    throw new Error(`failed to get email address update session: ${String(error)}`);
  }

  if (
    !compareEmailAddressUpdateSessionSecretAgainstHash(
      emailAddressUpdateSession,
      emailAddressUpdateSessionSecret,
    )
  ) {
    throw new InvalidEmailAddressUpdateSessionTokenError();
  }

  return emailAddressUpdateSession;
}

export const emailAddressUpdateSessionTokenCookieName = "email_address_update_session_token";

export async function validateRequestEmailAddressUpdateSessionToken(
  server: Server,
  request: Request,
): Promise<[EmailAddressUpdateSession, string]> {
  const emailAddressUpdateSessionToken = getCookie(
    request,
    emailAddressUpdateSessionTokenCookieName,
  );
  if (emailAddressUpdateSessionToken === null) {
    throw new InvalidEmailAddressUpdateSessionTokenError();
  }
  const emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
    server,
    emailAddressUpdateSessionToken,
  );
  return [emailAddressUpdateSession, emailAddressUpdateSessionToken];
}

export async function setEmailAddressUpdateSessionAsIdentityVerified(
  server: Server,
  emailAddressUpdateSessionId: string,
): Promise<void> {
  const results = await server.database.batch([
    server.database
      .prepare(
        "UPDATE email_address_update_session SET identityVerified = 1 WHERE id = ? AND identityVerified = 0 RETURNING id",
      )
      .bind(emailAddressUpdateSessionId),
    server.database
      .prepare(
        "DELETE FROM identity_verification_session WHERE verifyingAction = 'email_address_update' AND verifyingActionId = ? AND EXISTS (SELECT 1 FROM email_address_update_session WHERE email_address_update_session.id = ? AND email_address_update_session.identityVerified = 1)",
      )
      .bind(emailAddressUpdateSessionId, emailAddressUpdateSessionId),
  ]);
  if (results[0] === undefined || results[0].results.length < 1) {
    throw new ItemNotFoundError();
  }
}

export async function setEmailAddressUpdateSessionNewEmailAddress(
  server: Server,
  emailAddressUpdateSessionId: string,
  newEmailAddress: string,
): Promise<string> {
  const newEmailAddressVerificationCode = generateEmailAddressVerificationCode();
  const result = await server.database
    .prepare(
      "UPDATE email_address_update_session SET newEmailAddress = ?, newEmailAddressVerificationCode = ? WHERE id = ? AND newEmailAddress IS NULL",
    )
    .bind(newEmailAddress, newEmailAddressVerificationCode, emailAddressUpdateSessionId)
    .run();
  if (result.meta.changes < 1) {
    throw new ItemNotFoundError();
  }
  return newEmailAddressVerificationCode;
}

const completableEmailAddressUpdateSessionUserIdQuery = `SELECT auth_session.userId FROM email_address_update_session
INNER JOIN auth_session ON auth_session.id = email_address_update_session.authSessionId
WHERE email_address_update_session.id = ?
AND email_address_update_session.newEmailAddress IS NOT NULL
AND email_address_update_session.identityVerified = 1`;

export async function completeEmailAddressUpdate(
  server: Server,
  emailAddressUpdateSessionId: string,
): Promise<string> {
  let results: { results: Record<string, unknown>[] }[];
  try {
    results = await server.database.batch([
      server.database
        .prepare(
          `SELECT user.emailAddress FROM email_address_update_session
INNER JOIN auth_session ON email_address_update_session.authSessionId = auth_session.id
INNER JOIN user ON auth_session.userId = user.id
WHERE email_address_update_session.id = ?`,
        )
        .bind(emailAddressUpdateSessionId),
      server.database
        .prepare(
          `UPDATE user SET emailAddress = email_address_update_session.newEmailAddress FROM auth_session
INNER JOIN email_address_update_session ON auth_session.id = email_address_update_session.authSessionId
WHERE user.id = auth_session.userId
AND email_address_update_session.id = ?
AND email_address_update_session.newEmailAddress IS NOT NULL
AND email_address_update_session.identityVerified = 1
RETURNING user.id`,
        )
        .bind(emailAddressUpdateSessionId),
      server.database
        .prepare(
          `UPDATE identity_verification_session SET emailCodeHash = NULL, emailCodeSalt = NULL
WHERE authSessionId IN (SELECT id FROM auth_session WHERE userId = (${completableEmailAddressUpdateSessionUserIdQuery}))`,
        )
        .bind(emailAddressUpdateSessionId),
      server.database
        .prepare(
          `DELETE FROM email_code_signin_session WHERE userId = (${completableEmailAddressUpdateSessionUserIdQuery})`,
        )
        .bind(emailAddressUpdateSessionId),
      server.database
        .prepare(
          `DELETE FROM password_reset_session WHERE userId = (${completableEmailAddressUpdateSessionUserIdQuery}) AND userIdentityVerified = 0`,
        )
        .bind(emailAddressUpdateSessionId),
      server.database
        .prepare(
          "DELETE FROM email_address_update_session WHERE id = ? AND newEmailAddress IS NOT NULL AND identityVerified = 1",
        )
        .bind(emailAddressUpdateSessionId),
    ]);
  } catch (error) {
    if (isConstraintError(error)) {
      throw new ItemConflictError();
    }
    throw new Error(`failed to complete email address update: ${String(error)}`);
  }

  const oldEmailAddressRow = results[0]?.results[0];
  if (oldEmailAddressRow === undefined) {
    throw new ItemNotFoundError();
  }
  if (results[1] === undefined || results[1].results.length < 1) {
    throw new ItemNotFoundError();
  }

  return oldEmailAddressRow.emailAddress as string;
}

export async function deleteEmailAddressUpdateSession(
  server: Server,
  emailAddressUpdateSessionId: string,
): Promise<void> {
  const results = await server.database.batch([
    server.database
      .prepare("DELETE FROM email_address_update_session WHERE id = ? RETURNING id")
      .bind(emailAddressUpdateSessionId),
    server.database
      .prepare(
        "DELETE FROM identity_verification_session WHERE verifyingAction = 'email_address_update' AND verifyingActionId = ?",
      )
      .bind(emailAddressUpdateSessionId),
  ]);
  if (results[0] === undefined || results[0].results.length < 1) {
    throw new ItemNotFoundError();
  }
}
