import {
  completeAccountDeletion,
  createAccountDeletionSession,
  deleteAccountDeletionSession,
  InvalidAccountDeletionSessionTokenError,
  setAccountDeletionSessionAsIdentityVerified,
  validateAccountDeletionSessionToken,
} from "./account_deletion";
import {
  type AuthSession,
  createAuthSession,
  createAuthSessionTokenCookie,
  createBlankAuthSessionTokenCookie,
  deleteAuthSession,
  deleteUserAuthSessions,
  InvalidAuthSessionTokenError,
  validateAuthSessionAccessToken,
} from "./auth_session";
import { constantTimeCompare } from "./crypto";
import { verifyAccountIdentifierEmailAddressPattern } from "./email_address";
import {
  compareEmailAddressUpdateSessionNewEmailAddressVerificationCode,
  completeEmailAddressUpdate,
  createEmailAddressUpdateSession,
  deleteEmailAddressUpdateSession,
  type EmailAddressUpdateSession,
  InvalidEmailAddressUpdateSessionTokenError,
  setEmailAddressUpdateSessionAsIdentityVerified,
  setEmailAddressUpdateSessionNewEmailAddress,
  validateEmailAddressUpdateSessionToken,
} from "./email_address_update";
import {
  completeEmailCodeSigninSession,
  createEmailCodeSigninSessionFromUserEmailAddress,
  deleteEmailCodeSigninSession,
  getEmailCodeSigninSessionUserEmailAddress,
  InvalidEmailCodeSigninSessionTokenError,
  validateEmailCodeSigninSessionToken,
} from "./email_code_signin";
import {
  sendEmailAddressUpdatedNotificationEmail,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
  sendIdentityVerificationEmailCode,
  sendPasskeyDeletedNotificationEmail,
  sendPasskeyRegisteredNotificationEmail,
  sendPasswordResetEmailCodeEmail,
  sendPasswordUpdatedEmail,
  sendSignedInNotificationEmail,
  sendSigninEmailCode,
  sendSignupEmailAddressVerificationCodeEmail,
} from "./emails";
import { ItemConflictError, ItemNotFoundError } from "./errors";
import { hashWithSalt } from "./hashing";
import {
  completeIdentityVerification,
  getIdentityVerificationSessionUserEmailAddress,
  hashEmailCode,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionAccountDeletion,
  identityVerificationSessionVerifyingActionEmailAddressUpdate,
  identityVerificationSessionVerifyingActionPasskeyDeletion,
  identityVerificationSessionVerifyingActionPasskeyRegistration,
  InvalidIdentityVerificationSessionTokenError,
  issueIdentityVerificationSessionEmailCode,
  revokeIdentityVerificationSessionEmailCode,
  validateIdentityVerificationSessionToken,
} from "./identity_verification";
import { createAccessToken } from "./jwt";
import {
  emailTypeEmailAddressUpdatedNotification,
  emailTypeEmailAddressUpdateNewEmailAddressVerificationCode,
  emailTypeIdentityVerificationEmailCode,
  emailTypePasskeyDeletedNotification,
  emailTypePasskeyRegisteredNotification,
  emailTypePasswordResetEmailCode,
  emailTypePasswordUpdatedNotification,
  emailTypeSignedInNotification,
  emailTypeSigninEmailCode,
  emailTypeSignupEmailAddressVerificationCode,
  logActionInternalError,
  logRequestEmail,
  logRequestEvent,
  type RequestContext,
  type RequestEventTags,
} from "./logging";
import {
  checkPasskeyWebauthnCredentialIdAvailability,
  getPasskey,
  getPasskeyByWebauthnCredentialId,
  getUserPasskeyCount,
  getUserPasskeys,
  verifyPasskeyNamePattern,
} from "./passkey";
import {
  completePasskeyDeletion,
  createPasskeyDeletionSession,
  deletePasskeyDeletionSession,
  InvalidPasskeyDeletionSessionTokenError,
  validatePasskeyDeletionSessionToken,
} from "./passkey_deletion";
import {
  completePasskeyRegistration,
  createPasskeyRegistrationSession,
  deletePasskeyRegistrationSession,
  InvalidPasskeyRegistrationSessionTokenError,
  maxPasskeyCountLimit,
  setPasskeyRegistrationSessionPasskeyWebauthnCredential,
  validatePasskeyRegistrationSessionToken,
} from "./passkey_registration";
import {
  completePasskeySignin,
  createPasskeySigninAttempt,
  deletePasskeySigninAttempt,
  getPasskeySigninAttempt,
} from "./passkey_signin";
import {
  completePasswordReset,
  createPasswordResetFromUserEmailAddress,
  deletePasswordResetSession,
  getPasswordResetUserEmailAddress,
  hashPasswordResetEmailCode,
  InvalidPasswordResetTokenError,
  setPasswordResetSessionAsUserIdentityVerified,
  validatePasswordResetToken,
} from "./password_reset";
import {
  completePasswordUpdateSession,
  createPasswordUpdateSession,
  deletePasswordUpdateSession,
  InvalidPasswordUpdateSessionTokenError,
  setPasswordUpdateSessionAsUserIdentityVerified,
  validatePasswordUpdateSessionToken,
} from "./password_update";
import {
  requestEventAccountDeletionCompleted,
  requestEventAccountDeletionStarted,
  requestEventAccountDeletionUserPasswordVerificationFailed,
  requestEventAccountDeletionUserPasswordVerified,
  requestEventEmailAddressUpdateCompleted,
  requestEventEmailAddressUpdateNewEmailAddressVerificationFailed,
  requestEventEmailAddressUpdateStarted,
  requestEventEmailAddressUpdateUserPasswordVerificationFailed,
  requestEventEmailAddressUpdateUserPasswordVerified,
  requestEventEmailCodeSigninCompleted,
  requestEventEmailCodeSigninEmailCodeVerificationFailed,
  requestEventEmailCodeSigninStarted,
  requestEventIdentityVerificationEmailCodeIssued,
  requestEventIdentityVerificationEmailCodeVerificationCompleted,
  requestEventIdentityVerificationEmailCodeVerificationFailed,
  requestEventIdentityVerificationPasskeyVerificationCompleted,
  requestEventIdentityVerificationPasskeyWebauthnSignatureVerificationFailed,
  requestEventPasskeyDeletionCompleted,
  requestEventPasskeyDeletionStarted,
  requestEventPasskeyRegistrationCompleted,
  requestEventPasskeyRegistrationStarted,
  requestEventPasskeySigninCompleted,
  requestEventPasskeySigninSignatureVerificationFailed,
  requestEventPasskeySigninStarted,
  requestEventPasswordResetCodeVerificationFailed,
  requestEventPasswordResetCodeVerified,
  requestEventPasswordResetCompleted,
  requestEventPasswordResetStarted,
  requestEventPasswordUpdateCompleted,
  requestEventPasswordUpdateStarted,
  requestEventPasswordUpdateUserPasswordVerificationFailed,
  requestEventPasswordUpdateUserPasswordVerified,
  requestEventSignedIn,
  requestEventSigninPasswordVerificationFailed,
  requestEventSignupCompleted,
  requestEventSignupCompletedWithoutPasskeyRegistration,
  requestEventSignupCompletedWithPasskeyRegistration,
  requestEventSignupEmailAddressVerificationFailed,
  requestEventSignupEmailAddressVerified,
  requestEventSignupStarted,
} from "./request_events";
import type { Server } from "./server";
import { createSessionToken } from "./session";
import {
  compareSignupSessionEmailAddressVerificationCode,
  completeSignupWithoutPasskeyRegistration,
  completeSignupWithPasskeyRegistration,
  createSignupSession,
  deleteSignupSession,
  InvalidSignupSessionTokenError,
  setSignupSessionAsEmailAddressVerified,
  setSignupSessionPasskeyWebauthnCredential,
  validateSignupSessionToken,
} from "./signup";
import {
  checkUserEmailAddressAvailability,
  getUser,
  getUserByEmailAddress,
  hashUserPassword,
  verifyUserPasswordPattern,
  verifyUserPasswordStrength,
} from "./user";
import {
  InvalidOrUnknownCOSEPublicKeyError,
  parseAuthenticatorData,
  parseClientDataJSON,
  validatePasskeyRegistrationWebauthnAuthenticator,
  validatePasskeyVerificationWebauthnAuthenticator,
  validatePasskeyVerificationWebauthnClient,
  verifyAssertionSignatureWithCOSEPublicKey,
} from "./webauthn";
import { decodeBase64, encodeBase64 } from "@oslojs/encoding";

export const actionStartSignup = "start_signup";
export const actionCancelSignup = "cancel_signup";
export const actionSendSignupEmailAddressVerificationCode =
  "send_signup_email_address_verification_code";
export const actionVerifySignupEmailAddressVerificationCode =
  "verify_signup_email_address_verification_code";
export const actionSetSignupPassword = "set_signup_password";
export const actionCompleteSignupWithoutPasskeyRegistration =
  "complete_signup_without_passkey_registration";
export const actionSetSignupPasskeyWebauthnCredential = "set_signup_passkey_webauthn_credential";
export const actionSetSignupPasskeyName = "set_signup_passkey_name";

export const actionSignIn = "sign_in";

export const actionSignOut = "sign_out";
export const actionSignOutAllDevices = "sign_out_all_devices";

export type ActionResult =
  | { values: Record<string, unknown>; cookies?: string[] }
  | { errorCode: string; cookies?: string[] };

export type Action = (
  server: Server,
  context: RequestContext,
  values: ActionValues,
) => Promise<ActionResult>;

export class InvalidActionValuesError extends Error {
  constructor() {
    super("invalid action values");
  }
}

export class ActionValues {
  private object: Record<string, unknown>;

  constructor(object: Record<string, unknown>) {
    this.object = object;
  }

  getString(key: string): string {
    const value = this.object[key];
    if (typeof value !== "string") {
      throw new InvalidActionValuesError();
    }
    return value;
  }

  getBase64(key: string): Uint8Array {
    try {
      return decodeBase64(this.getString(key));
    } catch {
      throw new InvalidActionValuesError();
    }
  }
}

async function createSignedInResult(
  server: Server,
  authSession: AuthSession,
  authSessionToken: string,
): Promise<ActionResult> {
  const accessToken = await createAccessToken(server, authSession);
  return {
    values: { accessToken },
    cookies: [createAuthSessionTokenCookie(server, authSessionToken)],
  };
}

export async function startSignupAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailAddress = values.getString("emailAddress");

  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" };
  }

  let emailAddressAvailable: boolean;
  try {
    emailAddressAvailable = await checkUserEmailAddressAvailability(server, emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartSignup,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!emailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  if (!server.unverifiedEmailAddressEmailRateLimit.consume(emailAddress)) {
    return { errorCode: "rate_limited" };
  }

  let signupSession;
  let signupSessionSecret: Uint8Array;
  try {
    [signupSession, signupSessionSecret] = await createSignupSession(server, emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartSignup,
      `failed to create signup session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignupStarted, {
    signupSessionId: signupSession.id,
    emailAddress: signupSession.emailAddress,
  });

  try {
    await sendSignupEmailAddressVerificationCodeEmail(
      server,
      signupSession.emailAddress,
      signupSession.emailAddressVerificationCode,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartSignup,
      `failed to send signup email address verification code email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(
    server,
    context,
    signupSession.emailAddress,
    emailTypeSignupEmailAddressVerificationCode,
  );

  const signupSessionToken = createSessionToken(signupSession.id, signupSessionSecret);

  return { values: { signupSessionToken } };
}

export async function cancelSignupAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelSignup,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deleteSignupSession(server, signupSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelSignup,
      `failed to delete signup session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function sendSignupEmailAddressVerificationCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSendSignupEmailAddressVerificationCode,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (signupSession.emailAddressVerified) {
    return { errorCode: "email_address_already_verified" };
  }

  if (!server.unverifiedEmailAddressEmailRateLimit.consume(signupSession.emailAddress)) {
    return { errorCode: "rate_limited" };
  }

  try {
    await sendSignupEmailAddressVerificationCodeEmail(
      server,
      signupSession.emailAddress,
      signupSession.emailAddressVerificationCode,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSendSignupEmailAddressVerificationCode,
      `failed to send signup email address verification code email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(
    server,
    context,
    signupSession.emailAddress,
    emailTypeSignupEmailAddressVerificationCode,
  );

  return { values: {} };
}

export async function verifySignupEmailAddressVerificationCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");
  const verificationCode = values.getString("verificationCode");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifySignupEmailAddressVerificationCode,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (signupSession.emailAddressVerified) {
    return { errorCode: "email_address_already_verified" };
  }

  if (!server.emailAddressVerificationRateLimit.consume(signupSession.emailAddress)) {
    return { errorCode: "rate_limited" };
  }

  if (!compareSignupSessionEmailAddressVerificationCode(signupSession, verificationCode)) {
    logRequestEvent(server, context, requestEventSignupEmailAddressVerificationFailed, {
      signupSessionId: signupSession.id,
      emailAddress: signupSession.emailAddress,
    });
    return { errorCode: "incorrect_verification_code" };
  }

  try {
    await setSignupSessionAsEmailAddressVerified(server, signupSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifySignupEmailAddressVerificationCode,
      `failed to set signup session as email address verified: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignupEmailAddressVerified, {
    signupSessionId: signupSession.id,
    emailAddress: signupSession.emailAddress,
  });

  return { values: {} };
}

export async function setSignupPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");
  const password = values.getString("password");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPassword,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!signupSession.emailAddressVerified) {
    return { errorCode: "email_address_not_verified" };
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_set" };
  }

  if (!verifyUserPasswordPattern(password)) {
    return { errorCode: "invalid_password" };
  }

  let passwordStrong: boolean;
  try {
    passwordStrong = await verifyUserPasswordStrength(password);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPassword,
      `failed to verify user password strength: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!passwordStrong) {
    return { errorCode: "weak_password" };
  }

  let emailAddressAvailable: boolean;
  try {
    emailAddressAvailable = await checkUserEmailAddressAvailability(
      server,
      signupSession.emailAddress,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPassword,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!emailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  let user;
  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [user, authSession, authSessionSecret] = await completeSignupWithoutPasskeyRegistration(
      server,
      signupSession.id,
      password,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPassword,
      `failed to complete signup session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignupCompleted, {
    signupSessionId: signupSession.id,
    emailAddress: signupSession.emailAddress,
    userId: user.id,
    authSessionId: authSession.id,
  });

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}

export async function completeSignupWithoutPasskeyRegistrationAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!signupSession.emailAddressVerified) {
    return { errorCode: "email_address_not_verified" };
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_set" };
  }

  let emailAddressAvailable: boolean;
  try {
    emailAddressAvailable = await checkUserEmailAddressAvailability(
      server,
      signupSession.emailAddress,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!emailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  let user;
  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [user, authSession, authSessionSecret] = await completeSignupWithoutPasskeyRegistration(
      server,
      signupSession.id,
      null,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCompleteSignupWithoutPasskeyRegistration,
      `failed to complete signup: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignupCompletedWithoutPasskeyRegistration, {
    signupSessionId: signupSession.id,
    emailAddress: signupSession.emailAddress,
    userId: user.id,
    authSessionId: authSession.id,
  });

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}

export async function setSignupPasskeyWebauthnCredentialAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");
  const webauthnAuthenticatorData = values.getBase64("webauthnAuthenticatorData");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!signupSession.emailAddressVerified) {
    return { errorCode: "email_address_not_verified" };
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "passkey_webauthn_credential_already_set" };
  }

  if (signupSession.passkeyCOSEPublicKey !== null) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyWebauthnCredential,
      "signup passkey cose public key defined",
    );
    return { errorCode: "unexpected_error" };
  }
  if (signupSession.passkeyWebauthnAuthenticatorId !== null) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyWebauthnCredential,
      "signup passkey webauthn authenticator id defined",
    );
    return { errorCode: "unexpected_error" };
  }

  let webauthnAuthenticator;
  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData);
  } catch (error) {
    if (error instanceof InvalidOrUnknownCOSEPublicKeyError) {
      return { errorCode: "invalid_or_unsupported_public_key" };
    }
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  try {
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator);
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }
  const attestedCredential = webauthnAuthenticator.attestedCredential!;

  let webauthnCredentialIdAvailable: boolean;
  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      attestedCredential.credentialId,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to check passkey webauthn credential id availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" };
  }

  try {
    await setSignupSessionPasskeyWebauthnCredential(
      server,
      signupSession.id,
      attestedCredential.credentialId,
      attestedCredential.cosePublicKey,
      attestedCredential.aaguid,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyWebauthnCredential,
      `failed to set signup session passkey webauthn credential: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setSignupPasskeyNameAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const signupSessionToken = values.getString("signupSessionToken");
  const passkeyName = values.getString("passkeyName");

  let signupSession;
  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      `failed to validate signup session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!signupSession.emailAddressVerified) {
    return { errorCode: "email_address_not_verified" };
  }
  if (signupSession.passkeyWebauthnCredentialId === null) {
    return { errorCode: "passkey_webauthn_credential_not_set" };
  }

  if (signupSession.passkeyCOSEPublicKey === null) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      "signup passkey cose public key not defined",
    );
    return { errorCode: "unexpected_error" };
  }
  if (signupSession.passkeyWebauthnAuthenticatorId === null) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      "signup passkey webauthn authenticator id not defined",
    );
    return { errorCode: "unexpected_error" };
  }

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" };
  }

  let emailAddressAvailable: boolean;
  try {
    emailAddressAvailable = await checkUserEmailAddressAvailability(
      server,
      signupSession.emailAddress,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!emailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  let webauthnCredentialIdAvailable: boolean;
  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      signupSession.passkeyWebauthnCredentialId,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      `failed to check passkey webauthn credential id availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" };
  }

  let user;
  let passkey;
  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [user, passkey, authSession, authSessionSecret] = await completeSignupWithPasskeyRegistration(
      server,
      signupSession.id,
      passkeyName,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetSignupPasskeyName,
      `failed to complete signup with passkey registration: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignupCompletedWithPasskeyRegistration, {
    signupSessionId: signupSession.id,
    emailAddress: signupSession.emailAddress,
    userId: user.id,
    passkeyId: passkey.id,
    authSessionId: authSession.id,
  });

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}

export async function signInAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailAddress = values.getString("emailAddress");
  const password = values.getString("password");

  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" };
  }

  let user;
  try {
    user = await getUserByEmailAddress(server, emailAddress);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionSignIn,
      `failed to get user by email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userPasswordAuthenticationRateLimit.consume(user.id)) {
    return { errorCode: "rate_limited" };
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logRequestEvent(server, context, requestEventSigninPasswordVerificationFailed, {
      userId: user.id,
    });
    return { errorCode: "incorrect_password" };
  }
  const passwordHash = await hashUserPassword(password, user.passwordSalt);
  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logRequestEvent(server, context, requestEventSigninPasswordVerificationFailed, {
      userId: user.id,
    });
    return { errorCode: "incorrect_password" };
  }

  let authSession;
  let authSessionToken: string;
  try {
    ({ authSession, authSessionToken } = await createAuthSession(server, user.id));
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSignIn,
      `failed to create session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventSignedIn, {
    userId: user.id,
    authSessionId: authSession.id,
  });

  try {
    await sendSignedInNotificationEmail(server, user.emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSignIn,
      `failed to send signed in email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypeSignedInNotification);

  return await createSignedInResult(server, authSession, authSessionToken);
}

export async function signOutAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSignOut,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deleteAuthSession(server, authSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSignOut,
      `failed to delete auth session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {}, cookies: [createBlankAuthSessionTokenCookie(server)] };
}

export async function signOutAllDevicesAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSignOutAllDevices,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deleteUserAuthSessions(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSignOutAllDevices,
      `failed to delete user auth sessions: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {}, cookies: [createBlankAuthSessionTokenCookie(server)] };
}

export const actionStartEmailCodeSignin = "start_email_code_signin";
export const actionCancelEmailCodeSignin = "cancel_email_code_signin";
export const actionVerifyEmailCodeSigninEmailCode = "verify_email_code_signin_email_code";

export const actionStartPasskeySignin = "start_passkey_signin";
export const actionCancelPasskeySignin = "cancel_passkey_signin";
export const actionVerifyPasskeySigninWebauthnSignature =
  "verify_passkey_signin_webauthn_signature";

export const actionGetWebauthnCredentialIds = "get_webauthn_credential_ids";

export async function startPasskeySigninAction(
  server: Server,
  context: RequestContext,
  _values: ActionValues,
): Promise<ActionResult> {
  let passkeySigninAttempt;
  try {
    passkeySigninAttempt = await createPasskeySigninAttempt(server);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartPasskeySignin,
      `failed to create passkey signin: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeySigninStarted, {
    passkeySigninAttemptId: passkeySigninAttempt.id,
  });

  return {
    values: {
      passkeySigninAttemptId: passkeySigninAttempt.id,
      webauthnChallenge: encodeBase64(passkeySigninAttempt.challenge),
    },
  };
}

export async function cancelPasskeySigninAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const passkeySigninAttemptId = values.getString("passkeySigninAttemptId");

  let passkeySigninAttempt;
  try {
    passkeySigninAttempt = await getPasskeySigninAttempt(server, passkeySigninAttemptId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_signin_attempt_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeySignin,
      `failed to validate passkey sign in token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deletePasskeySigninAttempt(server, passkeySigninAttempt.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeySignin,
      `failed to complete passkey signin: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyPasskeySigninWebauthnSignatureAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const passkeySigninAttemptId = values.getString("passkeySigninAttemptId");
  const webauthnCredentialId = values.getBase64("webauthnCredentialId");
  const webauthnAuthenticatorData = values.getBase64("webauthnAuthenticatorData");
  const webauthnClientDataJSON = values.getBase64("webauthnClientDataJSON");
  const webauthnSignature = values.getBase64("webauthnSignature");

  let passkeySigninAttempt;
  try {
    passkeySigninAttempt = await getPasskeySigninAttempt(server, passkeySigninAttemptId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_signin_attempt_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to validate passkey sign in token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkey;
  try {
    passkey = await getPasskeyByWebauthnCredentialId(server, webauthnCredentialId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to get passkey by webauthn credential id: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let webauthnAuthenticator;
  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData);
    validatePasskeyVerificationWebauthnAuthenticator(server, webauthnAuthenticator);
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  let webauthnClient;
  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON);
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" };
  }
  try {
    validatePasskeyVerificationWebauthnClient(
      server,
      webauthnClient,
      passkeySigninAttempt.challenge,
    );
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  let signatureValid: boolean;
  try {
    signatureValid = await verifyAssertionSignatureWithCOSEPublicKey(
      passkey.cosePublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to verify assertion signature with cose public key: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!signatureValid) {
    logRequestEvent(server, context, requestEventPasskeySigninSignatureVerificationFailed, {
      passkeySigninAttemptId: passkeySigninAttempt.id,
      passkeyId: passkey.id,
      userId: passkey.userId,
    });
    return { errorCode: "invalid_webauthn_signature" };
  }

  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [authSession, authSessionSecret] = await completePasskeySignin(
      server,
      passkeySigninAttempt.id,
      passkey.userId,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to complete passkey signin: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeySigninCompleted, {
    passkeySigninAttemptId: passkeySigninAttempt.id,
    passkeyId: passkey.id,
    userId: passkey.userId,
    authSessionId: authSession.id,
  });

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await sendSignedInNotificationEmail(server, user.emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyPasskeySigninWebauthnSignature,
      `failed to send signed in email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypeSignedInNotification);

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}

export async function startEmailCodeSigninAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailAddress = values.getString("emailAddress");

  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" };
  }

  let user;
  try {
    user = await getUserByEmailAddress(server, emailAddress);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionStartEmailCodeSignin,
      `failed to get user by email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.unverifiedEmailAddressEmailRateLimit.consume(user.emailAddress)) {
    return { errorCode: "rate_limited" };
  }

  let emailCodeSigninSession;
  let emailCodeSigninSessionSecret: Uint8Array;
  let emailCode: string;
  try {
    [emailCodeSigninSession, emailCodeSigninSessionSecret, emailCode] =
      await createEmailCodeSigninSessionFromUserEmailAddress(server, user.emailAddress);
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionStartEmailCodeSignin,
      `failed to create email code signin session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventEmailCodeSigninStarted, {
    emailCodeSigninSessionId: emailCodeSigninSession.id,
    userId: emailCodeSigninSession.userId,
    emailAddress: user.emailAddress,
  });

  try {
    await sendSigninEmailCode(server, user.emailAddress, emailCode);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartEmailCodeSignin,
      `failed to send signin email code: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypeSigninEmailCode);

  const emailCodeSigninSessionToken = createSessionToken(
    emailCodeSigninSession.id,
    emailCodeSigninSessionSecret,
  );

  return { values: { emailCodeSigninSessionToken } };
}

export async function cancelEmailCodeSigninAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailCodeSigninSessionToken = values.getString("emailCodeSigninSessionToken");

  let emailCodeSigninSession;
  try {
    emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
      server,
      emailCodeSigninSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidEmailCodeSigninSessionTokenError) {
      return { errorCode: "invalid_email_code_signin_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelEmailCodeSignin,
      `failed to validate email code signin session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deleteEmailCodeSigninSession(server, emailCodeSigninSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelEmailCodeSignin,
      `failed to delete email code signin session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyEmailCodeSigninEmailCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailCodeSigninSessionToken = values.getString("emailCodeSigninSessionToken");
  const emailCode = values.getString("emailCode");

  let emailCodeSigninSession;
  try {
    emailCodeSigninSession = await validateEmailCodeSigninSessionToken(
      server,
      emailCodeSigninSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidEmailCodeSigninSessionTokenError) {
      return { errorCode: "invalid_email_code_signin_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to validate email code signin session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let userEmailAddress: string;
  try {
    userEmailAddress = await getEmailCodeSigninSessionUserEmailAddress(
      server,
      emailCodeSigninSession.id,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to get email code signin session user email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (
    !server.userEmailCodeVerificationAuthenticationRateLimit.consume(emailCodeSigninSession.userId)
  ) {
    return { errorCode: "rate_limited" };
  }

  const emailCodeHash = await hashWithSalt(emailCode, emailCodeSigninSession.emailCodeSalt);
  if (!constantTimeCompare(emailCodeSigninSession.emailCodeHash, emailCodeHash)) {
    logRequestEvent(server, context, requestEventEmailCodeSigninEmailCodeVerificationFailed, {
      emailCodeSigninSessionId: emailCodeSigninSession.id,
      userId: emailCodeSigninSession.userId,
      emailAddress: userEmailAddress,
    });
    return { errorCode: "incorrect_email_code" };
  }

  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [authSession, authSessionSecret] = await completeEmailCodeSigninSession(
      server,
      emailCodeSigninSession.id,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to complete email code signin: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventEmailCodeSigninCompleted, {
    emailCodeSigninSessionId: emailCodeSigninSession.id,
    userId: emailCodeSigninSession.userId,
    emailAddress: userEmailAddress,
    authSessionId: authSession.id,
  });

  try {
    await sendSignedInNotificationEmail(server, userEmailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyEmailCodeSigninEmailCode,
      `failed to send signed in email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, userEmailAddress, emailTypeSignedInNotification);

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}

export async function getWebauthnCredentialIdsAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionGetWebauthnCredentialIds,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeys;
  try {
    passkeys = await getUserPasskeys(server, authSession.userId);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionGetWebauthnCredentialIds,
      `failed to get user passkeys: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  const webauthnCredentialIds = passkeys.map((passkey) =>
    encodeBase64(passkey.webauthnCredentialId),
  );

  return { values: { webauthnCredentialIds } };
}

export const actionCancelIdentityVerification = "cancel_identity_verification";
export const actionVerifyIdentityVerificationPasskeyWebauthnSignature =
  "verify_identity_verification_passkey_webauthn_signature";
export const actionIssueIdentityVerificationEmailCode = "issue_identity_verification_email_code";
export const actionRevokeIdentityVerificationEmailCode = "revoke_identity_verification_email_code";
export const actionVerifyIdentityVerificationEmailCode = "verify_identity_verification_email_code";

export const actionStartEmailAddressUpdate = "start_email_address_update";
export const actionCancelEmailAddressUpdate = "cancel_email_address_update";
export const actionVerifyEmailAddressUpdateUserPassword =
  "verify_email_address_update_user_password";
export const actionSetEmailAddressUpdateNewEmailAddress =
  "set_email_address_update_new_email_address";
export const actionSendEmailAddressUpdateNewEmailAddressVerificationCode =
  "send_email_address_update_new_email_address_verification_code";
export const actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode =
  "verify_email_address_update_new_email_address_verification_code";

function createIdentityVerificationRequestEventTags(
  authSession: AuthSession,
  identityVerificationSession: IdentityVerificationSession,
): RequestEventTags {
  const tags: RequestEventTags = {
    authSessionId: authSession.id,
    userId: authSession.userId,
    identityVerificationSessionId: identityVerificationSession.id,
  };
  const { verifyingAction, verifyingActionId } = identityVerificationSession;
  if (verifyingAction === identityVerificationSessionVerifyingActionEmailAddressUpdate) {
    tags.emailAddressUpdateSessionId = verifyingActionId;
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyRegistration) {
    tags.passkeyRegistrationSessionId = verifyingActionId;
  } else if (verifyingAction === identityVerificationSessionVerifyingActionPasskeyDeletion) {
    tags.passkeyDeletionSessionId = verifyingActionId;
  } else if (verifyingAction === identityVerificationSessionVerifyingActionAccountDeletion) {
    tags.accountDeletionSessionId = verifyingActionId;
  }
  return tags;
}

async function validateAuthSessionAndIdentityVerificationSession(
  server: Server,
  context: RequestContext,
  actionName: string,
  values: ActionValues,
): Promise<{ errorCode: string } | [AuthSession, IdentityVerificationSession]> {
  const accessToken = values.getString("accessToken");
  const identityVerificationSessionToken = values.getString("identityVerificationSessionToken");

  let authSession: AuthSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionName,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let identityVerificationSession: IdentityVerificationSession;
  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionName,
      `failed to validate identity verification session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return [authSession, identityVerificationSession];
}

export async function cancelIdentityVerificationAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const validated = await validateAuthSessionAndIdentityVerificationSession(
    server,
    context,
    actionCancelIdentityVerification,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, identityVerificationSession] = validated;

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  let deleteSession: (server: Server, id: string) => Promise<void>;
  let sessionName: string;
  switch (identityVerificationSession.verifyingAction) {
    case identityVerificationSessionVerifyingActionEmailAddressUpdate:
      deleteSession = deleteEmailAddressUpdateSession;
      sessionName = "email address update session";
      break;
    case identityVerificationSessionVerifyingActionPasskeyRegistration:
      deleteSession = deletePasskeyRegistrationSession;
      sessionName = "passkey registration session";
      break;
    case identityVerificationSessionVerifyingActionPasskeyDeletion:
      deleteSession = deletePasskeyDeletionSession;
      sessionName = "passkey deletion session";
      break;
    case identityVerificationSessionVerifyingActionAccountDeletion:
      deleteSession = deleteAccountDeletionSession;
      sessionName = "account deletion session";
      break;
    default:
      logActionInternalError(
        server,
        context,
        actionCancelIdentityVerification,
        `unknown identity verification session verifying action '${identityVerificationSession.verifyingAction}'`,
      );
      return { errorCode: "unexpected_error" };
  }

  try {
    await deleteSession(server, identityVerificationSession.verifyingActionId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelIdentityVerification,
      `failed to delete ${sessionName}: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: { cancelledAction: identityVerificationSession.verifyingAction } };
}

export async function verifyIdentityVerificationPasskeyWebauthnSignatureAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const webauthnCredentialId = values.getBase64("webauthnCredentialId");
  const webauthnAuthenticatorData = values.getBase64("webauthnAuthenticatorData");
  const webauthnClientDataJSON = values.getBase64("webauthnClientDataJSON");
  const webauthnSignature = values.getBase64("webauthnSignature");

  const validated = await validateAuthSessionAndIdentityVerificationSession(
    server,
    context,
    actionVerifyIdentityVerificationPasskeyWebauthnSignature,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, identityVerificationSession] = validated;

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  let passkey;
  try {
    passkey = await getPasskeyByWebauthnCredentialId(server, webauthnCredentialId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to get passkey by webauthn credential id: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkey.userId !== authSession.userId) {
    return { errorCode: "user_mismatch" };
  }

  let webauthnAuthenticator;
  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData);
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }
  try {
    validatePasskeyVerificationWebauthnAuthenticator(server, webauthnAuthenticator);
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  let webauthnClient;
  try {
    webauthnClient = parseClientDataJSON(webauthnClientDataJSON);
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" };
  }
  try {
    validatePasskeyVerificationWebauthnClient(
      server,
      webauthnClient,
      identityVerificationSession.passkeyVerificationChallenge,
    );
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  let signatureValid: boolean;
  try {
    signatureValid = await verifyAssertionSignatureWithCOSEPublicKey(
      passkey.cosePublicKey,
      webauthnSignature,
      webauthnAuthenticatorData,
      webauthnClientDataJSON,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to verify assertion signature with cose public key: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!signatureValid) {
    logRequestEvent(
      server,
      context,
      requestEventIdentityVerificationPasskeyWebauthnSignatureVerificationFailed,
      {
        ...createIdentityVerificationRequestEventTags(authSession, identityVerificationSession),
        passkeyId: passkey.id,
      },
    );
    return { errorCode: "invalid_webauthn_signature" };
  }

  try {
    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationPasskeyWebauthnSignature,
      `failed to complete email address update identity verification: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventIdentityVerificationPasskeyVerificationCompleted, {
    ...createIdentityVerificationRequestEventTags(authSession, identityVerificationSession),
    passkeyId: passkey.id,
  });

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } };
}

export async function issueIdentityVerificationEmailCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const validated = await validateAuthSessionAndIdentityVerificationSession(
    server,
    context,
    actionIssueIdentityVerificationEmailCode,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, identityVerificationSession] = validated;

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  if (!server.userEmailRateLimit.consume(authSession.userId)) {
    return { errorCode: "rate_limited" };
  }

  let emailCode: string;
  let userEmailAddress: string;
  try {
    [emailCode, userEmailAddress] = await issueIdentityVerificationSessionEmailCode(
      server,
      identityVerificationSession.id,
    );
  } catch (error) {
    if (error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionIssueIdentityVerificationEmailCode,
      `failed to issue identity verification session email code: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventIdentityVerificationEmailCodeIssued, {
    ...createIdentityVerificationRequestEventTags(authSession, identityVerificationSession),
    emailAddress: userEmailAddress,
  });

  try {
    await sendIdentityVerificationEmailCode(server, userEmailAddress, emailCode);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionIssueIdentityVerificationEmailCode,
      `failed to send identity verification email code: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, userEmailAddress, emailTypeIdentityVerificationEmailCode);

  return { values: {} };
}

export async function revokeIdentityVerificationEmailCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const validated = await validateAuthSessionAndIdentityVerificationSession(
    server,
    context,
    actionRevokeIdentityVerificationEmailCode,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, identityVerificationSession] = validated;

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  if (identityVerificationSession.emailCodeHash === null) {
    return { errorCode: "email_code_not_issued" };
  }

  try {
    await revokeIdentityVerificationSessionEmailCode(server, identityVerificationSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionRevokeIdentityVerificationEmailCode,
      `failed to revoke identity verification session email code: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyIdentityVerificationEmailCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailCode = values.getString("emailCode");

  const validated = await validateAuthSessionAndIdentityVerificationSession(
    server,
    context,
    actionVerifyIdentityVerificationEmailCode,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, identityVerificationSession] = validated;

  let userEmailAddress: string;
  try {
    userEmailAddress = await getIdentityVerificationSessionUserEmailAddress(
      server,
      identityVerificationSession.id,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationEmailCode,
      `failed to get identity verification session user email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  if (identityVerificationSession.emailCodeHash === null) {
    return { errorCode: "email_code_not_issued" };
  }
  if (identityVerificationSession.emailCodeSalt === null) {
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationEmailCode,
      "identity verification session email code salt not defined",
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userEmailCodeVerificationAuthenticationRateLimit.consume(authSession.userId)) {
    return { errorCode: "rate_limited" };
  }

  const emailCodeHash = await hashEmailCode(emailCode, identityVerificationSession.emailCodeSalt);
  if (!constantTimeCompare(identityVerificationSession.emailCodeHash, emailCodeHash)) {
    logRequestEvent(server, context, requestEventIdentityVerificationEmailCodeVerificationFailed, {
      ...createIdentityVerificationRequestEventTags(authSession, identityVerificationSession),
      emailAddress: userEmailAddress,
    });
    return { errorCode: "incorrect_email_code" };
  }

  try {
    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyIdentityVerificationEmailCode,
      `failed to complete email address update identity verification: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventIdentityVerificationEmailCodeVerificationCompleted, {
    ...createIdentityVerificationRequestEventTags(authSession, identityVerificationSession),
    emailAddress: userEmailAddress,
  });

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } };
}

async function validateAuthSessionAndEmailAddressUpdateSession(
  server: Server,
  context: RequestContext,
  actionName: string,
  values: ActionValues,
): Promise<{ errorCode: string } | [AuthSession, EmailAddressUpdateSession]> {
  const accessToken = values.getString("accessToken");
  const emailAddressUpdateSessionToken = values.getString("emailAddressUpdateSessionToken");

  let authSession: AuthSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionName,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let emailAddressUpdateSession: EmailAddressUpdateSession;
  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionName,
      `failed to validate email address update session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  return [authSession, emailAddressUpdateSession];
}

export async function startEmailAddressUpdateAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession: AuthSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionStartEmailAddressUpdate,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let emailAddressUpdateSession;
  let emailAddressUpdateSessionSecret: Uint8Array;
  let identityVerificationSession;
  let identityVerificationSessionSecret: Uint8Array;
  try {
    [
      emailAddressUpdateSession,
      emailAddressUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret,
    ] = await createEmailAddressUpdateSession(server, authSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionStartEmailAddressUpdate,
      `failed to create email address update session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventEmailAddressUpdateStarted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    emailAddressUpdateSessionId: emailAddressUpdateSession.id,
    identityVerificationSessionId: identityVerificationSession.id,
  });

  return {
    values: {
      emailAddressUpdateSessionToken: createSessionToken(
        emailAddressUpdateSession.id,
        emailAddressUpdateSessionSecret,
      ),
      identityVerificationSessionToken: createSessionToken(
        identityVerificationSession.id,
        identityVerificationSessionSecret,
      ),
    },
  };
}

export async function cancelEmailAddressUpdateAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const validated = await validateAuthSessionAndEmailAddressUpdateSession(
    server,
    context,
    actionCancelEmailAddressUpdate,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [, emailAddressUpdateSession] = validated;

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  try {
    await deleteEmailAddressUpdateSession(server, emailAddressUpdateSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelEmailAddressUpdate,
      `failed to delete email address update session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyEmailAddressUpdateUserPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const password = values.getString("password");

  const validated = await validateAuthSessionAndEmailAddressUpdateSession(
    server,
    context,
    actionVerifyEmailAddressUpdateUserPassword,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, emailAddressUpdateSession] = validated;

  if (emailAddressUpdateSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userPasswordAuthenticationRateLimit.consume(user.id)) {
    return { errorCode: "rate_limited" };
  }

  const failedTags: RequestEventTags = {
    authSessionId: authSession.id,
    userId: authSession.userId,
    emailAddressUpdateSessionId: emailAddressUpdateSession.id,
  };
  if (user.passwordHash === null || user.passwordSalt === null) {
    logRequestEvent(
      server,
      context,
      requestEventEmailAddressUpdateUserPasswordVerificationFailed,
      failedTags,
    );
    return { errorCode: "incorrect_password" };
  }
  const passwordHash = await hashUserPassword(password, user.passwordSalt);
  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logRequestEvent(
      server,
      context,
      requestEventEmailAddressUpdateUserPasswordVerificationFailed,
      failedTags,
    );
    return { errorCode: "incorrect_password" };
  }

  logRequestEvent(server, context, requestEventEmailAddressUpdateUserPasswordVerified, failedTags);

  try {
    await setEmailAddressUpdateSessionAsIdentityVerified(server, emailAddressUpdateSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateUserPassword,
      `failed to set email address update session as user identity verified: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setEmailAddressUpdateNewEmailAddressAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const newEmailAddress = values.getString("newEmailAddress");

  const validated = await validateAuthSessionAndEmailAddressUpdateSession(
    server,
    context,
    actionSetEmailAddressUpdateNewEmailAddress,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [, emailAddressUpdateSession] = validated;

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }
  if (emailAddressUpdateSession.newEmailAddress !== null) {
    return { errorCode: "new_email_address_already_set" };
  }

  if (!verifyAccountIdentifierEmailAddressPattern(newEmailAddress)) {
    return { errorCode: "invalid_email_address" };
  }

  let newEmailAddressAvailable: boolean;
  try {
    newEmailAddressAvailable = await checkUserEmailAddressAvailability(server, newEmailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!newEmailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  if (!server.unverifiedEmailAddressEmailRateLimit.consume(newEmailAddress)) {
    return { errorCode: "rate_limited" };
  }

  let newEmailAddressVerificationCode: string;
  try {
    newEmailAddressVerificationCode = await setEmailAddressUpdateSessionNewEmailAddress(
      server,
      emailAddressUpdateSession.id,
      newEmailAddress,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to set email address update session new email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
      server,
      newEmailAddress,
      newEmailAddressVerificationCode,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetEmailAddressUpdateNewEmailAddress,
      `failed to send email address update new email address verification code email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(
    server,
    context,
    newEmailAddress,
    emailTypeEmailAddressUpdateNewEmailAddressVerificationCode,
  );

  return { values: {} };
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const validated = await validateAuthSessionAndEmailAddressUpdateSession(
    server,
    context,
    actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [, emailAddressUpdateSession] = validated;

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }
  if (emailAddressUpdateSession.newEmailAddress === null) {
    return { errorCode: "new_email_address_not_set" };
  }
  if (emailAddressUpdateSession.newEmailAddressVerificationCode === null) {
    logActionInternalError(
      server,
      context,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      "new email address verification code not defined",
    );
    return { errorCode: "unexpected_error" };
  }

  if (
    !server.unverifiedEmailAddressEmailRateLimit.consume(emailAddressUpdateSession.newEmailAddress)
  ) {
    return { errorCode: "rate_limited" };
  }

  try {
    await sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
      server,
      emailAddressUpdateSession.newEmailAddress,
      emailAddressUpdateSession.newEmailAddressVerificationCode,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to send email address update new email address verification code email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(
    server,
    context,
    emailAddressUpdateSession.newEmailAddress,
    emailTypeEmailAddressUpdateNewEmailAddressVerificationCode,
  );

  return { values: {} };
}

export async function verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const verificationCode = values.getString("verificationCode");

  const validated = await validateAuthSessionAndEmailAddressUpdateSession(
    server,
    context,
    actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
    values,
  );
  if (!Array.isArray(validated)) {
    return validated;
  }
  const [authSession, emailAddressUpdateSession] = validated;

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }
  if (emailAddressUpdateSession.newEmailAddress === null) {
    return { errorCode: "new_email_address_not_set" };
  }
  if (emailAddressUpdateSession.newEmailAddressVerificationCode === null) {
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      "new email address verification code not defined",
    );
    return { errorCode: "unexpected_error" };
  }

  if (
    !server.emailAddressVerificationRateLimit.consume(emailAddressUpdateSession.newEmailAddress)
  ) {
    return { errorCode: "rate_limited" };
  }

  if (
    !compareEmailAddressUpdateSessionNewEmailAddressVerificationCode(
      emailAddressUpdateSession,
      verificationCode,
    )
  ) {
    logRequestEvent(
      server,
      context,
      requestEventEmailAddressUpdateNewEmailAddressVerificationFailed,
      {
        authSessionId: authSession.id,
        userId: authSession.userId,
        emailAddressUpdateSessionId: emailAddressUpdateSession.id,
        emailAddress: emailAddressUpdateSession.newEmailAddress,
      },
    );
    return { errorCode: "incorrect_verification_code" };
  }

  let newEmailAddressAvailable: boolean;
  try {
    newEmailAddressAvailable = await checkUserEmailAddressAvailability(
      server,
      emailAddressUpdateSession.newEmailAddress,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to check user email address availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!newEmailAddressAvailable) {
    return { errorCode: "email_address_already_used" };
  }

  let oldUserEmailAddress: string;
  try {
    oldUserEmailAddress = await completeEmailAddressUpdate(server, emailAddressUpdateSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to complete email address update: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventEmailAddressUpdateCompleted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    emailAddressUpdateSessionId: emailAddressUpdateSession.id,
    emailAddress: emailAddressUpdateSession.newEmailAddress,
  });

  try {
    await sendEmailAddressUpdatedNotificationEmail(server, oldUserEmailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
      `failed to send email address update email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, oldUserEmailAddress, emailTypeEmailAddressUpdatedNotification);

  return { values: {} };
}

export const actionStartPasskeyRegistration = "start_passkey_registration";
export const actionCancelPasskeyRegistration = "cancel_passkey_registration";
export const actionSetPasskeyRegistrationPasskeyWebauthnCredential =
  "set_passkey_registration_passkey_webauthn_credential";
export const actionSetPasskeyRegistrationPasskeyName = "set_passkey_registration_passkey_name";

export const actionStartPasskeyDeletion = "start_passkey_deletion";
export const actionCancelPasskeyDeletion = "cancel_passkey_deletion";
export const actionConfirmPasskeyDeletion = "confirm_passkey_deletion";

export const actionStartAccountDeletion = "start_account_deletion";
export const actionCancelAccountDeletion = "cancel_account_deletion";
export const actionVerifyAccountDeletionUserPassword = "verify_account_deletion_user_password";
export const actionConfirmAccountDeletion = "confirm_account_deletion";

export async function startPasskeyRegistrationAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeyRegistration,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let userPasskeyCount: number;
  try {
    userPasskeyCount = await getUserPasskeyCount(server, authSession.userId);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartPasskeyRegistration,
      `failed to get user passkey count: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (userPasskeyCount >= maxPasskeyCountLimit) {
    return { errorCode: "passkey_limit_reached" };
  }

  let passkeyRegistrationSession;
  let passkeyRegistrationSessionSecret: Uint8Array;
  let identityVerificationSession;
  let identityVerificationSessionSecret: Uint8Array;
  try {
    [
      passkeyRegistrationSession,
      passkeyRegistrationSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret,
    ] = await createPasskeyRegistrationSession(server, authSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeyRegistration,
      `failed to create passkey registration session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeyRegistrationStarted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passkeyRegistrationSessionId: passkeyRegistrationSession.id,
    identityVerificationSessionId: identityVerificationSession.id,
  });

  const passkeyRegistrationSessionToken = createSessionToken(
    passkeyRegistrationSession.id,
    passkeyRegistrationSessionSecret,
  );
  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret,
  );

  return { values: { passkeyRegistrationSessionToken, identityVerificationSessionToken } };
}

export async function cancelPasskeyRegistrationAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyRegistrationSessionToken = values.getString("passkeyRegistrationSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyRegistration,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyRegistrationSession;
  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyRegistration,
      `failed to validate passkey registration session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  try {
    await deletePasskeyRegistrationSession(server, passkeyRegistrationSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyRegistration,
      `failed to delete passkey registration session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setPasskeyRegistrationPasskeyWebauthnCredentialAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyRegistrationSessionToken = values.getString("passkeyRegistrationSessionToken");
  const webauthnAuthenticatorData = values.getBase64("webauthnAuthenticatorData");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyRegistrationSession;
  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to validate passkey registration session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }
  if (passkeyRegistrationSession.passkeyWebauthnCredentialId !== null) {
    return { errorCode: "webauthn_credential_already_set" };
  }

  let webauthnAuthenticator;
  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData);
  } catch (error) {
    if (error instanceof InvalidOrUnknownCOSEPublicKeyError) {
      return { errorCode: "invalid_or_unsupported_public_key" };
    }
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }

  try {
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator);
  } catch {
    return { errorCode: "invalid_webauthn_authenticator_data" };
  }
  const attestedCredential = webauthnAuthenticator.attestedCredential!;

  let webauthnCredentialIdAvailable: boolean;
  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      attestedCredential.credentialId,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to check passkey webauthn credential id availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" };
  }

  try {
    await setPasskeyRegistrationSessionPasskeyWebauthnCredential(
      server,
      passkeyRegistrationSession.id,
      attestedCredential.credentialId,
      attestedCredential.cosePublicKey,
      attestedCredential.aaguid,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyWebauthnCredential,
      `failed to set passkey registration session passkey webauthn credential: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setPasskeyRegistrationPasskeyNameAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyRegistrationSessionToken = values.getString("passkeyRegistrationSessionToken");
  const passkeyName = values.getString("passkeyName");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyRegistrationSession;
  try {
    passkeyRegistrationSession = await validatePasskeyRegistrationSessionToken(
      server,
      passkeyRegistrationSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return { errorCode: "invalid_passkey_registration_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to validate passkey registration session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }
  if (passkeyRegistrationSession.passkeyWebauthnCredentialId === null) {
    return { errorCode: "webauthn_credential_not_set" };
  }

  if (!verifyPasskeyNamePattern(passkeyName)) {
    return { errorCode: "invalid_passkey_name" };
  }

  if (passkeyRegistrationSession.passkeyCOSEPublicKey === null) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      "passkey registration session passkey cose public key not defined",
    );
    return { errorCode: "unexpected_error" };
  }
  if (passkeyRegistrationSession.passkeyWebauthnAuthenticatorId === null) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      "passkey registration session passkey webauthn authenticator id not defined",
    );
    return { errorCode: "unexpected_error" };
  }

  let userPasskeyCount: number;
  try {
    userPasskeyCount = await getUserPasskeyCount(server, authSession.userId);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to get user passkey count: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (userPasskeyCount >= maxPasskeyCountLimit) {
    return { errorCode: "passkey_limit_reached" };
  }

  let webauthnCredentialIdAvailable: boolean;
  try {
    webauthnCredentialIdAvailable = await checkPasskeyWebauthnCredentialIdAvailability(
      server,
      passkeyRegistrationSession.passkeyWebauthnCredentialId,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to check passkey webauthn credential id availability: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!webauthnCredentialIdAvailable) {
    return { errorCode: "webauthn_credential_id_already_used" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkey;
  try {
    passkey = await completePasskeyRegistration(server, passkeyRegistrationSession.id, passkeyName);
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to complete passkey registration: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeyRegistrationCompleted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passkeyRegistrationSessionId: passkeyRegistrationSession.id,
    passkeyId: passkey.id,
  });

  try {
    await sendPasskeyRegisteredNotificationEmail(server, user.emailAddress, passkey.name);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasskeyRegistrationPasskeyName,
      `failed to send passkey registered notification email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypePasskeyRegisteredNotification);

  return { values: {} };
}

export async function startPasskeyDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyId = values.getString("passkeyId");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkey;
  try {
    passkey = await getPasskey(server, passkeyId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "passkey_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeyDeletion,
      `failed to get passkey: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (passkey.userId !== authSession.userId) {
    return { errorCode: "passkey_not_found" };
  }

  let passkeyDeletionSession;
  let passkeyDeletionSessionSecret: Uint8Array;
  let identityVerificationSession;
  let identityVerificationSessionSecret: Uint8Array;
  try {
    [
      passkeyDeletionSession,
      passkeyDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret,
    ] = await createPasskeyDeletionSession(server, authSession.id, passkey.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasskeyDeletion,
      `failed to create passkey deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeyDeletionStarted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passkeyDeletionSessionId: passkeyDeletionSession.id,
    passkeyId: passkeyDeletionSession.passkeyId,
    identityVerificationSessionId: identityVerificationSession.id,
  });

  const passkeyDeletionSessionToken = createSessionToken(
    passkeyDeletionSession.id,
    passkeyDeletionSessionSecret,
  );
  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret,
  );

  return { values: { passkeyDeletionSessionToken, identityVerificationSessionToken } };
}

export async function cancelPasskeyDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyDeletionSessionToken = values.getString("passkeyDeletionSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyDeletionSession;
  try {
    passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
      server,
      passkeyDeletionSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasskeyDeletionSessionTokenError) {
      return { errorCode: "invalid_passkey_deletion_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyDeletion,
      `failed to validate passkey deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!passkeyDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  try {
    await deletePasskeyDeletionSession(server, passkeyDeletionSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasskeyDeletion,
      `failed to delete passkey deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function confirmPasskeyDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passkeyDeletionSessionToken = values.getString("passkeyDeletionSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmPasskeyDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyDeletionSession;
  try {
    passkeyDeletionSession = await validatePasskeyDeletionSessionToken(
      server,
      passkeyDeletionSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasskeyDeletionSessionTokenError) {
      return { errorCode: "invalid_passkey_deletion_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmPasskeyDeletion,
      `failed to validate passkey deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!passkeyDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmPasskeyDeletion,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passkeyName: string;
  try {
    passkeyName = await completePasskeyDeletion(server, passkeyDeletionSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmPasskeyDeletion,
      `failed to complete passkey deletion: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasskeyDeletionCompleted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passkeyDeletionSessionId: passkeyDeletionSession.id,
    passkeyId: passkeyDeletionSession.passkeyId,
  });

  try {
    await sendPasskeyDeletedNotificationEmail(server, user.emailAddress, passkeyName);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionConfirmPasskeyDeletion,
      `failed to send passkey deleted notification email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypePasskeyDeletedNotification);

  return { values: {} };
}

export async function startAccountDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionStartAccountDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let accountDeletionSession;
  let accountDeletionSessionSecret: Uint8Array;
  let identityVerificationSession;
  let identityVerificationSessionSecret: Uint8Array;
  try {
    [
      accountDeletionSession,
      accountDeletionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret,
    ] = await createAccountDeletionSession(server, authSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionStartAccountDeletion,
      `failed to create account deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventAccountDeletionStarted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    accountDeletionSessionId: accountDeletionSession.id,
    identityVerificationSessionId: identityVerificationSession.id,
  });

  const accountDeletionSessionToken = createSessionToken(
    accountDeletionSession.id,
    accountDeletionSessionSecret,
  );
  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret,
  );

  return { values: { accountDeletionSessionToken, identityVerificationSessionToken } };
}

export async function cancelAccountDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const accountDeletionSessionToken = values.getString("accountDeletionSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelAccountDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let accountDeletionSession;
  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelAccountDeletion,
      `failed to validate account deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!accountDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  try {
    await deleteAccountDeletionSession(server, accountDeletionSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelAccountDeletion,
      `failed to delete account deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyAccountDeletionUserPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const accountDeletionSessionToken = values.getString("accountDeletionSessionToken");
  const password = values.getString("password");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyAccountDeletionUserPassword,
      `failed to validate session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let accountDeletionSession;
  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyAccountDeletionUserPassword,
      `failed to validate account deletion session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (accountDeletionSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyAccountDeletionUserPassword,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userPasswordAuthenticationRateLimit.consume(user.id)) {
    return { errorCode: "rate_limited" };
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logRequestEvent(server, context, requestEventAccountDeletionUserPasswordVerificationFailed, {
      authSessionId: authSession.id,
      userId: authSession.userId,
      accountDeletionSessionId: accountDeletionSession.id,
    });
    return { errorCode: "incorrect_password" };
  }
  const passwordHash = await hashUserPassword(password, user.passwordSalt);
  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logRequestEvent(server, context, requestEventAccountDeletionUserPasswordVerificationFailed, {
      authSessionId: authSession.id,
      userId: authSession.userId,
      accountDeletionSessionId: accountDeletionSession.id,
    });
    return { errorCode: "incorrect_password" };
  }

  try {
    await setAccountDeletionSessionAsIdentityVerified(server, accountDeletionSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyAccountDeletionUserPassword,
      `failed to set account deletion session as user identity verified: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventAccountDeletionUserPasswordVerified, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    accountDeletionSessionId: accountDeletionSession.id,
  });

  return { values: {} };
}

export async function confirmAccountDeletionAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const accountDeletionSessionToken = values.getString("accountDeletionSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmAccountDeletion,
      `failed to validate auth session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let accountDeletionSession;
  try {
    accountDeletionSession = await validateAccountDeletionSessionToken(
      server,
      accountDeletionSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return { errorCode: "invalid_account_deletion_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmAccountDeletion,
      `failed to validate account deletion session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }
  if (!accountDeletionSession.identityVerified) {
    return { errorCode: "identity_not_verified" };
  }

  try {
    await completeAccountDeletion(server, accountDeletionSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionConfirmAccountDeletion,
      `failed to complete account deletion: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventAccountDeletionCompleted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    accountDeletionSessionId: accountDeletionSession.id,
  });

  return { values: {}, cookies: [createBlankAuthSessionTokenCookie(server)] };
}

export const actionStartPasswordUpdate = "start_password_update";
export const actionCancelPasswordUpdate = "cancel_password_update";
export const actionVerifyPasswordUpdateUserPassword = "verify_password_update_user_password";
export const actionSetPasswordUpdateNewPassword = "set_password_update_new_password";

export const actionStartPasswordReset = "start_password_reset";
export const actionCancelPasswordReset = "cancel_password_reset";
export const actionVerifyPasswordResetEmailCode = "verify_password_reset_email_code";
export const actionSetPasswordResetNewPassword = "set_password_reset_new_password";

export async function startPasswordUpdateAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasswordUpdate,
      `failed to validate session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passwordUpdateSession;
  let passwordUpdateSessionSecret: Uint8Array;
  try {
    [passwordUpdateSession, passwordUpdateSessionSecret] = await createPasswordUpdateSession(
      server,
      authSession.id,
    );
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartPasswordUpdate,
      `failed to create password update: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasswordUpdateStarted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passwordUpdateSessionId: passwordUpdateSession.id,
  });

  const passwordUpdateSessionToken = createSessionToken(
    passwordUpdateSession.id,
    passwordUpdateSessionSecret,
  );

  return { values: { passwordUpdateSessionToken } };
}

export async function cancelPasswordUpdateAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passwordUpdateSessionToken = values.getString("passwordUpdateSessionToken");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasswordUpdate,
      `failed to validate session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passwordUpdateSession;
  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasswordUpdate,
      `failed to validate password update session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  try {
    await deletePasswordUpdateSession(server, passwordUpdateSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionCancelPasswordUpdate,
      `failed to delete password update session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyPasswordUpdateUserPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passwordUpdateSessionToken = values.getString("passwordUpdateSessionToken");
  const password = values.getString("password");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordUpdateUserPassword,
      `failed to validate session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passwordUpdateSession;
  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordUpdateUserPassword,
      `failed to validate password update session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  if (passwordUpdateSession.userIdentityVerified) {
    return { errorCode: "user_identity_already_verified" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordUpdateUserPassword,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userPasswordAuthenticationRateLimit.consume(user.id)) {
    return { errorCode: "rate_limited" };
  }

  let passwordCorrect = false;
  if (user.passwordHash !== null && user.passwordSalt !== null) {
    const passwordHash = await hashUserPassword(password, user.passwordSalt);
    passwordCorrect = constantTimeCompare(user.passwordHash, passwordHash);
  }
  if (!passwordCorrect) {
    logRequestEvent(server, context, requestEventPasswordUpdateUserPasswordVerificationFailed, {
      authSessionId: authSession.id,
      userId: authSession.userId,
      passwordUpdateSessionId: passwordUpdateSession.id,
    });
    return { errorCode: "incorrect_password" };
  }

  logRequestEvent(server, context, requestEventPasswordUpdateUserPasswordVerified, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passwordUpdateSessionId: passwordUpdateSession.id,
  });

  try {
    await setPasswordUpdateSessionAsUserIdentityVerified(server, passwordUpdateSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordUpdateUserPassword,
      `failed to set password update session as user identity verified: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setPasswordUpdateNewPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const accessToken = values.getString("accessToken");
  const passwordUpdateSessionToken = values.getString("passwordUpdateSessionToken");
  const newPassword = values.getString("newPassword");

  let authSession;
  try {
    authSession = await validateAuthSessionAccessToken(server, accessToken);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to validate session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  let passwordUpdateSession;
  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken,
    );
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to validate password update session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" };
  }

  if (!passwordUpdateSession.userIdentityVerified) {
    return { errorCode: "user_identity_not_verified" };
  }

  if (!verifyUserPasswordPattern(newPassword)) {
    return { errorCode: "invalid_password" };
  }

  let newPasswordStrong: boolean;
  try {
    newPasswordStrong = await verifyUserPasswordStrength(newPassword);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to verify user password strength: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!newPasswordStrong) {
    return { errorCode: "weak_password" };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to get user: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await completePasswordUpdateSession(server, passwordUpdateSession.id, newPassword);
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to complete password update: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasswordUpdateCompleted, {
    authSessionId: authSession.id,
    userId: authSession.userId,
    passwordUpdateSessionId: passwordUpdateSession.id,
  });

  try {
    await sendPasswordUpdatedEmail(server, user.emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasswordUpdateNewPassword,
      `failed to send password update email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypePasswordUpdatedNotification);

  return { values: {} };
}

export async function startPasswordResetAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const emailAddress = values.getString("emailAddress");

  if (!verifyAccountIdentifierEmailAddressPattern(emailAddress)) {
    return { errorCode: "invalid_email_address" };
  }

  let user;
  try {
    user = await getUserByEmailAddress(server, emailAddress);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" };
    }
    logActionInternalError(
      server,
      context,
      actionStartPasswordReset,
      `failed to get user by email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.unverifiedEmailAddressEmailRateLimit.consume(user.emailAddress)) {
    return { errorCode: "rate_limited" };
  }

  let passwordResetSession;
  let passwordResetSessionSecret: Uint8Array;
  let emailCode: string;
  try {
    [passwordResetSession, passwordResetSessionSecret, emailCode] =
      await createPasswordResetFromUserEmailAddress(server, user.emailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartPasswordReset,
      `failed to create password reset: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasswordResetStarted, {
    passwordResetSessionId: passwordResetSession.id,
    userId: passwordResetSession.userId,
    emailAddress: user.emailAddress,
  });

  try {
    await sendPasswordResetEmailCodeEmail(server, user.emailAddress, emailCode);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionStartPasswordReset,
      `failed to send password reset verification email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, user.emailAddress, emailTypePasswordResetEmailCode);

  const passwordResetSessionToken = createSessionToken(
    passwordResetSession.id,
    passwordResetSessionSecret,
  );

  return { values: { passwordResetSessionToken } };
}

export async function cancelPasswordResetAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const passwordResetSessionToken = values.getString("passwordResetSessionToken");

  let passwordResetSession;
  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken);
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionCancelPasswordReset,
      `failed to validate password reset session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  try {
    await deletePasswordResetSession(server, passwordResetSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionCancelPasswordReset,
      `failed to delete password reset session: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function verifyPasswordResetEmailCodeAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const passwordResetSessionToken = values.getString("passwordResetSessionToken");
  const emailCode = values.getString("emailCode");

  let passwordResetSession;
  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken);
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordResetEmailCode,
      `failed to validate password reset session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (passwordResetSession.userIdentityVerified) {
    return { errorCode: "user_identity_already_verified" };
  }

  let userEmailAddress: string;
  try {
    userEmailAddress = await getPasswordResetUserEmailAddress(server, passwordResetSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordResetEmailCode,
      `failed to get password reset session user email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!server.userPasswordResetCodeVerificationRateLimit.consume(passwordResetSession.userId)) {
    return { errorCode: "rate_limited" };
  }

  const emailCodeHash = await hashPasswordResetEmailCode(
    emailCode,
    passwordResetSession.emailCodeSalt,
  );
  if (!constantTimeCompare(passwordResetSession.emailCodeHash, emailCodeHash)) {
    logRequestEvent(server, context, requestEventPasswordResetCodeVerificationFailed, {
      passwordResetSessionId: passwordResetSession.id,
      userId: passwordResetSession.userId,
      emailAddress: userEmailAddress,
    });
    return { errorCode: "incorrect_email_code" };
  }

  logRequestEvent(server, context, requestEventPasswordResetCodeVerified, {
    passwordResetSessionId: passwordResetSession.id,
    userId: passwordResetSession.userId,
    emailAddress: userEmailAddress,
  });

  try {
    await setPasswordResetSessionAsUserIdentityVerified(server, passwordResetSession.id);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionVerifyPasswordResetEmailCode,
      `failed to set password reset session as user identity verified: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  return { values: {} };
}

export async function setPasswordResetNewPasswordAction(
  server: Server,
  context: RequestContext,
  values: ActionValues,
): Promise<ActionResult> {
  const passwordResetSessionToken = values.getString("passwordResetSessionToken");
  const newPassword = values.getString("newPassword");

  let passwordResetSession;
  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken);
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordResetNewPassword,
      `failed to validate password reset session token: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!passwordResetSession.userIdentityVerified) {
    return { errorCode: "verification_code_not_verified" };
  }

  let userEmailAddress: string;
  try {
    userEmailAddress = await getPasswordResetUserEmailAddress(server, passwordResetSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordResetNewPassword,
      `failed to get password reset session user email address: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  if (!verifyUserPasswordPattern(newPassword)) {
    return { errorCode: "invalid_password" };
  }

  let newPasswordStrong: boolean;
  try {
    newPasswordStrong = await verifyUserPasswordStrength(newPassword);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasswordResetNewPassword,
      `failed to verify user password strength: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }
  if (!newPasswordStrong) {
    return { errorCode: "weak_password" };
  }

  let authSession;
  let authSessionSecret: Uint8Array;
  try {
    [authSession, authSessionSecret] = await completePasswordReset(
      server,
      passwordResetSession.id,
      newPassword,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" };
    }
    logActionInternalError(
      server,
      context,
      actionSetPasswordResetNewPassword,
      `failed to complete password reset: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEvent(server, context, requestEventPasswordResetCompleted, {
    passwordResetSessionId: passwordResetSession.id,
    userId: passwordResetSession.userId,
    emailAddress: userEmailAddress,
    authSessionId: authSession.id,
  });

  try {
    await sendPasswordUpdatedEmail(server, userEmailAddress);
  } catch (error) {
    logActionInternalError(
      server,
      context,
      actionSetPasswordResetNewPassword,
      `failed to send password update email: ${String(error)}`,
    );
    return { errorCode: "unexpected_error" };
  }

  logRequestEmail(server, context, userEmailAddress, emailTypePasswordUpdatedNotification);

  return await createSignedInResult(
    server,
    authSession,
    createSessionToken(authSession.id, authSessionSecret),
  );
}
