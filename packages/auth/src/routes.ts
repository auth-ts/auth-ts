import {
  type AccountDeletionSession,
  accountDeletionSessionTokenCookieName,
  InvalidAccountDeletionSessionTokenError,
  validateRequestAccountDeletionSessionToken,
} from "./account_deletion";
import { type Action, type ActionResult, ActionValues, InvalidActionValuesError } from "./actions";
import {
  type AuthSession,
  createAuthSessionTokenCookie,
  createBlankAuthSessionTokenCookie,
  InvalidAuthSessionTokenError,
  validateRequestAuthSessionToken,
} from "./auth_session";
import {
  type EmailAddressUpdateSession,
  emailAddressUpdateSessionTokenCookieName,
  InvalidEmailAddressUpdateSessionTokenError,
  validateRequestEmailAddressUpdateSessionToken,
} from "./email_address_update";
import {
  emailCodeSigninSessionTokenCookieName,
  getEmailCodeSigninSessionUserEmailAddress,
  InvalidEmailCodeSigninSessionTokenError,
  validateRequestEmailCodeSigninSessionToken,
} from "./email_code_signin";
import { ItemNotFoundError } from "./errors";
import {
  getIdentityVerificationSessionUserEmailAddress,
  type IdentityVerificationSession,
  identityVerificationSessionTokenCookieName,
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken,
} from "./identity_verification";
import { createAccessToken, getJSONWebKeySet } from "./jwt";
import {
  logActionErrorResult,
  logActionSuccessResult,
  logRouteInternalError,
  type RequestContext,
} from "./logging";
import { getPasskey, getUserPasskeyCount, getUserPasskeys } from "./passkey";
import {
  InvalidPasskeyDeletionSessionTokenError,
  type PasskeyDeletionSession,
  passkeyDeletionSessionTokenCookieName,
  validateRequestPasskeyDeletionSessionToken,
} from "./passkey_deletion";
import {
  InvalidPasskeyRegistrationSessionTokenError,
  maxPasskeyCountLimit,
  type PasskeyRegistrationSession,
  passkeyRegistrationSessionTokenCookieName,
  validateRequestPasskeyRegistrationSessionToken,
} from "./passkey_registration";
import { createPasskeySigninAttempt } from "./passkey_signin";
import {
  getPasswordResetUserEmailAddress,
  InvalidPasswordResetTokenError,
  passwordResetSessionTokenCookieName,
  validateRequestPasswordResetToken,
} from "./password_reset";
import {
  InvalidPasswordUpdateSessionTokenError,
  passwordUpdateSessionTokenCookieName,
  validateRequestPasswordUpdateSessionToken,
} from "./password_update";
import {
  createServer,
  getRequestContext,
  getWebauthnAuthenticatorName,
  type Server,
  type SharedServer,
} from "./server";
import { createBlankSessionTokenCookie } from "./session";
import {
  InvalidSignupSessionTokenError,
  signupSessionTokenCookieName,
  validateRequestSignupSessionToken,
} from "./signup";
import { getUser } from "./user";
import { encodeBase64 } from "@oslojs/encoding";
import * as actions from "./actions";

const actionMap: Record<string, Action> = {
  [actions.actionStartSignup]: actions.startSignupAction,
  [actions.actionCancelSignup]: actions.cancelSignupAction,
  [actions.actionSendSignupEmailAddressVerificationCode]:
    actions.sendSignupEmailAddressVerificationCodeAction,
  [actions.actionVerifySignupEmailAddressVerificationCode]:
    actions.verifySignupEmailAddressVerificationCodeAction,
  [actions.actionSetSignupPassword]: actions.setSignupPasswordAction,
  [actions.actionCompleteSignupWithoutPasskeyRegistration]:
    actions.completeSignupWithoutPasskeyRegistrationAction,
  [actions.actionSetSignupPasskeyWebauthnCredential]:
    actions.setSignupPasskeyWebauthnCredentialAction,
  [actions.actionSetSignupPasskeyName]: actions.setSignupPasskeyNameAction,
  [actions.actionSignIn]: actions.signInAction,
  [actions.actionSignOut]: actions.signOutAction,
  [actions.actionSignOutAllDevices]: actions.signOutAllDevicesAction,
  [actions.actionStartEmailCodeSignin]: actions.startEmailCodeSigninAction,
  [actions.actionCancelEmailCodeSignin]: actions.cancelEmailCodeSigninAction,
  [actions.actionVerifyEmailCodeSigninEmailCode]: actions.verifyEmailCodeSigninEmailCodeAction,
  [actions.actionStartPasskeySignin]: actions.startPasskeySigninAction,
  [actions.actionCancelPasskeySignin]: actions.cancelPasskeySigninAction,
  [actions.actionVerifyPasskeySigninWebauthnSignature]:
    actions.verifyPasskeySigninWebauthnSignatureAction,
  [actions.actionGetWebauthnCredentialIds]: actions.getWebauthnCredentialIdsAction,
  [actions.actionCancelIdentityVerification]: actions.cancelIdentityVerificationAction,
  [actions.actionVerifyIdentityVerificationPasskeyWebauthnSignature]:
    actions.verifyIdentityVerificationPasskeyWebauthnSignatureAction,
  [actions.actionIssueIdentityVerificationEmailCode]:
    actions.issueIdentityVerificationEmailCodeAction,
  [actions.actionRevokeIdentityVerificationEmailCode]:
    actions.revokeIdentityVerificationEmailCodeAction,
  [actions.actionVerifyIdentityVerificationEmailCode]:
    actions.verifyIdentityVerificationEmailCodeAction,
  [actions.actionStartEmailAddressUpdate]: actions.startEmailAddressUpdateAction,
  [actions.actionCancelEmailAddressUpdate]: actions.cancelEmailAddressUpdateAction,
  [actions.actionVerifyEmailAddressUpdateUserPassword]:
    actions.verifyEmailAddressUpdateUserPasswordAction,
  [actions.actionSetEmailAddressUpdateNewEmailAddress]:
    actions.setEmailAddressUpdateNewEmailAddressAction,
  [actions.actionSendEmailAddressUpdateNewEmailAddressVerificationCode]:
    actions.sendEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  [actions.actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode]:
    actions.verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  [actions.actionStartPasskeyRegistration]: actions.startPasskeyRegistrationAction,
  [actions.actionCancelPasskeyRegistration]: actions.cancelPasskeyRegistrationAction,
  [actions.actionSetPasskeyRegistrationPasskeyWebauthnCredential]:
    actions.setPasskeyRegistrationPasskeyWebauthnCredentialAction,
  [actions.actionSetPasskeyRegistrationPasskeyName]:
    actions.setPasskeyRegistrationPasskeyNameAction,
  [actions.actionStartPasskeyDeletion]: actions.startPasskeyDeletionAction,
  [actions.actionCancelPasskeyDeletion]: actions.cancelPasskeyDeletionAction,
  [actions.actionConfirmPasskeyDeletion]: actions.confirmPasskeyDeletionAction,
  [actions.actionStartAccountDeletion]: actions.startAccountDeletionAction,
  [actions.actionCancelAccountDeletion]: actions.cancelAccountDeletionAction,
  [actions.actionVerifyAccountDeletionUserPassword]:
    actions.verifyAccountDeletionUserPasswordAction,
  [actions.actionConfirmAccountDeletion]: actions.confirmAccountDeletionAction,
  [actions.actionStartPasswordUpdate]: actions.startPasswordUpdateAction,
  [actions.actionCancelPasswordUpdate]: actions.cancelPasswordUpdateAction,
  [actions.actionVerifyPasswordUpdateUserPassword]: actions.verifyPasswordUpdateUserPasswordAction,
  [actions.actionSetPasswordUpdateNewPassword]: actions.setPasswordUpdateNewPasswordAction,
  [actions.actionStartPasswordReset]: actions.startPasswordResetAction,
  [actions.actionCancelPasswordReset]: actions.cancelPasswordResetAction,
  [actions.actionVerifyPasswordResetEmailCode]: actions.verifyPasswordResetEmailCodeAction,
  [actions.actionSetPasswordResetNewPassword]: actions.setPasswordResetNewPasswordAction,
};

const maxBodySize = 1024 * 16;

export async function handleRequest(
  shared: SharedServer,
  request: Request,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path =
    url.pathname.endsWith("/") && url.pathname !== "/" ? url.pathname.slice(0, -1) : url.pathname;

  let route: (server: Server, request: Request, context: RequestContext) => Promise<Response>;
  if (path === "/action" && request.method === "POST") {
    route = actionRoute;
  } else if (path === "/token" && request.method === "POST") {
    route = tokenRoute;
  } else if (path === "/.well-known/jwks.json" && request.method === "GET") {
    route = jwksRoute;
  } else {
    return null;
  }

  const context = getRequestContext(shared, request);
  if (context.clientIPAddress !== "" && !shared.requestRateLimit.consume(context.clientIPAddress)) {
    return new Response(null, { status: 429 });
  }

  const server = await createServer(shared, request);
  return await route(server, request, context);
}

async function actionRoute(
  server: Server,
  request: Request,
  context: RequestContext,
): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Site") !== "same-origin") {
    return new Response(null, { status: 403 });
  }

  const contentTypeHeader = request.headers.get("Content-Type");
  if (contentTypeHeader !== null) {
    const [mediaType, ...parameters] = contentTypeHeader
      .split(";")
      .map((part) => part.trim().toLowerCase());
    if (mediaType !== "application/json") {
      return new Response(null, { status: 415 });
    }
    for (const parameter of parameters) {
      const [name, value] = parameter.split("=").map((part) => part.trim());
      if (name === "charset" && value?.replaceAll('"', "") !== "utf-8") {
        return new Response(null, { status: 415 });
      }
    }
  }

  const bodyBytes = new Uint8Array(await request.arrayBuffer());
  if (bodyBytes.byteLength > maxBodySize) {
    return new Response(null, { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return new Response(null, { status: 400 });
  }
  const { action: actionName, values } = body as { action?: unknown; values?: unknown };
  if (
    typeof actionName !== "string" ||
    typeof values !== "object" ||
    values === null ||
    Array.isArray(values)
  ) {
    return new Response(null, { status: 400 });
  }

  const action = Object.hasOwn(actionMap, actionName) ? actionMap[actionName] : undefined;
  if (action === undefined) {
    return new Response(null, { status: 400 });
  }

  let result: ActionResult;
  try {
    result = await action(server, context, new ActionValues(values as Record<string, unknown>));
  } catch (error) {
    if (error instanceof InvalidActionValuesError) {
      return new Response(null, { status: 400 });
    }
    throw error;
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate",
  });
  for (const cookie of result.cookies ?? []) {
    headers.append("Set-Cookie", cookie);
  }

  if ("errorCode" in result) {
    logActionErrorResult(server, context, actionName, result.errorCode);
    return new Response(
      JSON.stringify({ ok: false, requestId: context.requestId, errorCode: result.errorCode }),
      {
        status: 200,
        headers,
      },
    );
  }

  logActionSuccessResult(server, context, actionName);
  return new Response(
    JSON.stringify({ ok: true, requestId: context.requestId, values: result.values }),
    {
      status: 200,
      headers,
    },
  );
}

async function tokenRoute(
  server: Server,
  request: Request,
  context: RequestContext,
): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Site") !== "same-origin") {
    return new Response(null, { status: 403 });
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate",
  });

  let authSession;
  let authSessionToken: string;
  try {
    [authSession, authSessionToken] = await validateRequestAuthSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      headers.append("Set-Cookie", createBlankAuthSessionTokenCookie(server));
      return new Response(
        JSON.stringify({
          ok: false,
          requestId: context.requestId,
          errorCode: "invalid_auth_session_token",
        }),
        {
          status: 401,
          headers,
        },
      );
    }
    logRouteInternalError(
      server,
      context,
      "token",
      `failed to validate request auth session token: ${String(error)}`,
    );
    return new Response(null, { status: 500 });
  }

  const accessToken = await createAccessToken(server, authSession);
  headers.append("Set-Cookie", createAuthSessionTokenCookie(server, authSessionToken));
  return new Response(
    JSON.stringify({ ok: true, requestId: context.requestId, values: { accessToken } }),
    {
      status: 200,
      headers,
    },
  );
}

async function jwksRoute(server: Server): Promise<Response> {
  return new Response(JSON.stringify(await getJSONWebKeySet(server)), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export type PageResult<T> =
  | { redirect: string; cookies: string[] }
  | { data: T; cookies: string[] };

async function isSignedIn(server: Server, request: Request): Promise<boolean> {
  try {
    await validateRequestAuthSessionToken(server, request);
    return true;
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return false;
    }
    throw new Error(`failed to validate request auth session token: ${String(error)}`);
  }
}

export async function homePage(server: Server, request: Request): Promise<PageResult<{}>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  return { data: {}, cookies: [] };
}

export async function signUpPage(server: Server, request: Request): Promise<PageResult<{}>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  return { data: {}, cookies: [] };
}

async function getRequestSignupSession(server: Server, request: Request) {
  try {
    return await validateRequestSignupSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return null;
    }
    throw new Error(`failed to validate request signup session token: ${String(error)}`);
  }
}

export async function signUpVerifyEmailAddressPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ signupSessionToken: string; signupEmailAddress: string }>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  const result = await getRequestSignupSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-up",
      cookies: [createBlankSessionTokenCookie(signupSessionTokenCookieName, server.https())],
    };
  }
  const [signupSession, signupSessionToken] = result;
  if (signupSession.emailAddressVerified) {
    return { redirect: "/sign-up/register-passkey", cookies: [] };
  }
  return {
    data: { signupSessionToken, signupEmailAddress: signupSession.emailAddress },
    cookies: [],
  };
}

export async function signUpRegisterPasskeyPage(
  server: Server,
  request: Request,
): Promise<
  PageResult<{ signupSessionToken: string; signupTargetUserId: string; signupEmailAddress: string }>
> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  const result = await getRequestSignupSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-up",
      cookies: [createBlankSessionTokenCookie(signupSessionTokenCookieName, server.https())],
    };
  }
  const [signupSession, signupSessionToken] = result;
  if (!signupSession.emailAddressVerified) {
    return { redirect: "/sign-up/verify-email-address", cookies: [] };
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { redirect: "/sign-up/register-passkey/set-passkey-name", cookies: [] };
  }
  return {
    data: {
      signupSessionToken,
      signupTargetUserId: signupSession.targetUserId,
      signupEmailAddress: signupSession.emailAddress,
    },
    cookies: [],
  };
}

export async function signUpRegisterPasskeySetPasskeyNamePage(
  server: Server,
  request: Request,
): Promise<PageResult<{ signupSessionToken: string; passkeyNameSuggestion: string }>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  const result = await getRequestSignupSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-up",
      cookies: [createBlankSessionTokenCookie(signupSessionTokenCookieName, server.https())],
    };
  }
  const [signupSession, signupSessionToken] = result;
  if (!signupSession.emailAddressVerified) {
    return { redirect: "/sign-up/verify-email-address", cookies: [] };
  }
  if (signupSession.passkeyWebauthnAuthenticatorId === null) {
    return { redirect: "/sign-up/register-passkey", cookies: [] };
  }
  const passkeyNameSuggestion =
    getWebauthnAuthenticatorName(server, signupSession.passkeyWebauthnAuthenticatorId) ?? "";
  return { data: { signupSessionToken, passkeyNameSuggestion }, cookies: [] };
}

export async function signUpSetPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ signupSessionToken: string; signupEmailAddress: string }>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  const result = await getRequestSignupSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-up",
      cookies: [createBlankSessionTokenCookie(signupSessionTokenCookieName, server.https())],
    };
  }
  const [signupSession, signupSessionToken] = result;
  if (!signupSession.emailAddressVerified) {
    return { redirect: "/sign-up/verify-email-address", cookies: [] };
  }
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    return { redirect: "/sign-up/register-passkey/set-passkey-name", cookies: [] };
  }
  return {
    data: { signupSessionToken, signupEmailAddress: signupSession.emailAddress },
    cookies: [],
  };
}

export async function accountPage(
  server: Server,
  request: Request,
): Promise<
  PageResult<{
    userId: string;
    userEmailAddress: string;
    userPasswordSet: boolean;
    passkeys: { id: string; name: string }[];
    passkeyRegistrationAvailable: boolean;
  }>
> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }
  const passkeys = await getUserPasskeys(server, user.id);
  return {
    data: {
      userId: user.id,
      userEmailAddress: user.emailAddress,
      userPasswordSet: user.passwordHash !== null,
      passkeys: passkeys.map((passkey) => ({ id: passkey.id, name: passkey.name })),
      passkeyRegistrationAvailable: passkeys.length < maxPasskeyCountLimit,
    },
    cookies: [],
  };
}

export async function signInPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passkeySigninAttemptId: string; passkeySigninWebauthnChallenge: string }>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }
  let passkeySigninAttempt;
  try {
    passkeySigninAttempt = await createPasskeySigninAttempt(server);
  } catch (error) {
    throw new Error(`failed to create passkey signin attempt: ${String(error)}`);
  }
  return {
    data: {
      passkeySigninAttemptId: passkeySigninAttempt.id,
      passkeySigninWebauthnChallenge: encodeBase64(passkeySigninAttempt.challenge),
    },
    cookies: [],
  };
}

export async function signInVerifyEmailCodePage(
  server: Server,
  request: Request,
): Promise<PageResult<{ emailCodeSigninSessionToken: string; userEmailAddress: string }>> {
  if (await isSignedIn(server, request)) {
    return { redirect: "/account", cookies: [] };
  }

  let emailCodeSigninSession;
  let emailCodeSigninSessionToken: string;
  try {
    [emailCodeSigninSession, emailCodeSigninSessionToken] =
      await validateRequestEmailCodeSigninSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidEmailCodeSigninSessionTokenError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankSessionTokenCookie(emailCodeSigninSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(`failed to validate request email code signin session token: ${String(error)}`);
  }

  let userEmailAddress: string;
  try {
    userEmailAddress = await getEmailCodeSigninSessionUserEmailAddress(
      server,
      emailCodeSigninSession.id,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankSessionTokenCookie(emailCodeSigninSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(`failed to get email code signin session user email address: ${String(error)}`);
  }

  return { data: { emailCodeSigninSessionToken, userEmailAddress }, cookies: [] };
}

async function getRequestAuthSession(
  server: Server,
  request: Request,
): Promise<AuthSession | null> {
  try {
    const [authSession] = await validateRequestAuthSessionToken(server, request);
    return authSession;
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return null;
    }
    throw new Error(`failed to validate request auth session token: ${String(error)}`);
  }
}

async function getRequestIdentityVerificationSession(
  server: Server,
  request: Request,
): Promise<[IdentityVerificationSession, string] | null> {
  try {
    return await validateRequestIdentityVerificationSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return null;
    }
    throw new Error(
      `failed to validate request identity verification session token: ${String(error)}`,
    );
  }
}

async function getRequestEmailAddressUpdateSession(
  server: Server,
  request: Request,
): Promise<[EmailAddressUpdateSession, string] | null> {
  try {
    return await validateRequestEmailAddressUpdateSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return null;
    }
    throw new Error(
      `failed to validate request email address update session token: ${String(error)}`,
    );
  }
}

export async function verifyIdentityPage(
  server: Server,
  request: Request,
): Promise<
  PageResult<{
    identityVerificationSessionToken: string;
    identityVerificationPasskeyVerificationChallenge: string;
    verifyingAction: string;
    hasPasskeys: boolean;
    userPasswordSet: boolean;
  }>
> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const result = await getRequestIdentityVerificationSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-in",
      cookies: [
        createBlankSessionTokenCookie(identityVerificationSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [identityVerificationSession, identityVerificationSessionToken] = result;
  if (identityVerificationSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(identityVerificationSessionTokenCookieName, server.https()),
      ],
    };
  }
  const user = await getUser(server, authSession.userId);
  const passkeyCount = await getUserPasskeyCount(server, authSession.userId);
  return {
    data: {
      identityVerificationSessionToken,
      identityVerificationPasskeyVerificationChallenge: encodeBase64(
        identityVerificationSession.passkeyVerificationChallenge,
      ),
      verifyingAction: identityVerificationSession.verifyingAction,
      hasPasskeys: passkeyCount > 0,
      userPasswordSet: user.passwordHash !== null,
    },
    cookies: [],
  };
}

export async function verifyIdentityVerifyEmailCodePage(
  server: Server,
  request: Request,
): Promise<PageResult<{ identityVerificationSessionToken: string; userEmailAddress: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const result = await getRequestIdentityVerificationSession(server, request);
  if (result === null) {
    return {
      redirect: "/sign-in",
      cookies: [
        createBlankSessionTokenCookie(identityVerificationSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [identityVerificationSession, identityVerificationSessionToken] = result;
  if (identityVerificationSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(identityVerificationSessionTokenCookieName, server.https()),
      ],
    };
  }
  if (identityVerificationSession.emailCodeHash === null) {
    return { redirect: "/verify-identity", cookies: [] };
  }
  if (identityVerificationSession.emailCodeSalt === null) {
    throw new Error("identity verification session email code salt not defined");
  }
  let userEmailAddress: string;
  try {
    userEmailAddress = await getIdentityVerificationSessionUserEmailAddress(
      server,
      identityVerificationSession.id,
    );
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankSessionTokenCookie(identityVerificationSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(
      `failed to get identity verification session user email address: ${String(error)}`,
    );
  }
  return { data: { identityVerificationSessionToken, userEmailAddress }, cookies: [] };
}

export async function updateEmailAddressVerifyPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ emailAddressUpdateSessionToken: string; userEmailAddress: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const result = await getRequestEmailAddressUpdateSession(server, request);
  if (result === null) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [emailAddressUpdateSession, emailAddressUpdateSessionToken] = result;
  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  if (emailAddressUpdateSession.identityVerified) {
    return { redirect: "/update-email-address/set-new-email-address", cookies: [] };
  }
  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }
  return {
    data: { emailAddressUpdateSessionToken, userEmailAddress: user.emailAddress },
    cookies: [],
  };
}

export async function updateEmailAddressSetNewEmailAddressPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ emailAddressUpdateSessionToken: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const result = await getRequestEmailAddressUpdateSession(server, request);
  if (result === null) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [emailAddressUpdateSession, emailAddressUpdateSessionToken] = result;
  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  if (!emailAddressUpdateSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }
  if (emailAddressUpdateSession.newEmailAddress !== null) {
    return { redirect: "/update-email-address/verify-new-email-address", cookies: [] };
  }
  return { data: { emailAddressUpdateSessionToken }, cookies: [] };
}

export async function updateEmailAddressVerifyNewEmailAddressPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ emailAddressUpdateSessionToken: string; newEmailAddress: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const result = await getRequestEmailAddressUpdateSession(server, request);
  if (result === null) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [emailAddressUpdateSession, emailAddressUpdateSessionToken] = result;
  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(emailAddressUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  if (!emailAddressUpdateSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }
  if (emailAddressUpdateSession.newEmailAddress === null) {
    return { redirect: "/update-email-address/set-new-email-address", cookies: [] };
  }
  if (emailAddressUpdateSession.newEmailAddressVerificationCode === null) {
    throw new Error("new email address verification code not defined");
  }
  return {
    data: {
      emailAddressUpdateSessionToken,
      newEmailAddress: emailAddressUpdateSession.newEmailAddress,
    },
    cookies: [],
  };
}

async function getRequestPasskeyRegistrationSession(
  server: Server,
  request: Request,
): Promise<[PasskeyRegistrationSession, string] | null> {
  try {
    return await validateRequestPasskeyRegistrationSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidPasskeyRegistrationSessionTokenError) {
      return null;
    }
    throw new Error(
      `failed to validate request passkey registration session token: ${String(error)}`,
    );
  }
}

async function getRequestPasskeyDeletionSession(
  server: Server,
  request: Request,
): Promise<[PasskeyDeletionSession, string] | null> {
  try {
    return await validateRequestPasskeyDeletionSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidPasskeyDeletionSessionTokenError) {
      return null;
    }
    throw new Error(`failed to validate request passkey deletion session token: ${String(error)}`);
  }
}

async function getRequestAccountDeletionSession(
  server: Server,
  request: Request,
): Promise<[AccountDeletionSession, string] | null> {
  try {
    return await validateRequestAccountDeletionSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidAccountDeletionSessionTokenError) {
      return null;
    }
    throw new Error(`failed to validate request account deletion session token: ${String(error)}`);
  }
}

export async function registerPasskeyCreatePasskeyPage(
  server: Server,
  request: Request,
): Promise<
  PageResult<{ passkeyRegistrationSessionToken: string; userId: string; userEmailAddress: string }>
> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const blankPasskeyRegistrationSessionTokenCookie = createBlankSessionTokenCookie(
    passkeyRegistrationSessionTokenCookieName,
    server.https(),
  );
  const result = await getRequestPasskeyRegistrationSession(server, request);
  if (result === null) {
    return { redirect: "/account", cookies: [blankPasskeyRegistrationSessionTokenCookie] };
  }
  const [passkeyRegistrationSession, passkeyRegistrationSessionToken] = result;
  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { redirect: "/account", cookies: [blankPasskeyRegistrationSessionTokenCookie] };
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }
  if (passkeyRegistrationSession.passkeyWebauthnCredentialId !== null) {
    return { redirect: "/register-passkey/set-passkey-name", cookies: [] };
  }
  if (passkeyRegistrationSession.passkeyCOSEPublicKey !== null) {
    throw new Error("passkey registration session passkey cose public key defined");
  }
  if (passkeyRegistrationSession.passkeyWebauthnAuthenticatorId !== null) {
    throw new Error("passkey registration session passkey webauthn authenticator id defined");
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankAuthSessionTokenCookie(server),
          blankPasskeyRegistrationSessionTokenCookie,
        ],
      };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }

  return {
    data: { passkeyRegistrationSessionToken, userId: user.id, userEmailAddress: user.emailAddress },
    cookies: [],
  };
}

export async function registerPasskeySetPasskeyNamePage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passkeyRegistrationSessionToken: string; passkeyNameSuggestion: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const blankPasskeyRegistrationSessionTokenCookie = createBlankSessionTokenCookie(
    passkeyRegistrationSessionTokenCookieName,
    server.https(),
  );
  const result = await getRequestPasskeyRegistrationSession(server, request);
  if (result === null) {
    return { redirect: "/account", cookies: [blankPasskeyRegistrationSessionTokenCookie] };
  }
  const [passkeyRegistrationSession, passkeyRegistrationSessionToken] = result;
  if (passkeyRegistrationSession.authSessionId !== authSession.id) {
    return { redirect: "/account", cookies: [blankPasskeyRegistrationSessionTokenCookie] };
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }
  if (passkeyRegistrationSession.passkeyWebauthnCredentialId === null) {
    return { redirect: "/register-passkey/create-passkey", cookies: [] };
  }
  if (passkeyRegistrationSession.passkeyCOSEPublicKey === null) {
    throw new Error("passkey registration session passkey cose public key not defined");
  }
  if (passkeyRegistrationSession.passkeyWebauthnAuthenticatorId === null) {
    throw new Error("passkey registration session passkey webauthn authenticator id not defined");
  }

  const passkeyNameSuggestion =
    getWebauthnAuthenticatorName(
      server,
      passkeyRegistrationSession.passkeyWebauthnAuthenticatorId,
    ) ?? "";

  return { data: { passkeyRegistrationSessionToken, passkeyNameSuggestion }, cookies: [] };
}

export async function deletePasskeyConfirmPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passkeyDeletionSessionToken: string; passkeyName: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const blankPasskeyDeletionSessionTokenCookie = createBlankSessionTokenCookie(
    passkeyDeletionSessionTokenCookieName,
    server.https(),
  );
  const result = await getRequestPasskeyDeletionSession(server, request);
  if (result === null) {
    return { redirect: "/account", cookies: [blankPasskeyDeletionSessionTokenCookie] };
  }
  const [passkeyDeletionSession, passkeyDeletionSessionToken] = result;
  if (passkeyDeletionSession.authSessionId !== authSession.id) {
    return { redirect: "/account", cookies: [blankPasskeyDeletionSessionTokenCookie] };
  }
  if (!passkeyDeletionSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }

  let passkey;
  try {
    passkey = await getPasskey(server, passkeyDeletionSession.passkeyId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { redirect: "/account", cookies: [blankPasskeyDeletionSessionTokenCookie] };
    }
    throw new Error(`failed to get passkey: ${String(error)}`);
  }

  return { data: { passkeyDeletionSessionToken, passkeyName: passkey.name }, cookies: [] };
}

export async function deleteAccountVerifyPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ accountDeletionSessionToken: string; userEmailAddress: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const blankAccountDeletionSessionTokenCookie = createBlankSessionTokenCookie(
    accountDeletionSessionTokenCookieName,
    server.https(),
  );
  const result = await getRequestAccountDeletionSession(server, request);
  if (result === null) {
    return { redirect: "/account", cookies: [blankAccountDeletionSessionTokenCookie] };
  }
  const [accountDeletionSession, accountDeletionSessionToken] = result;
  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { redirect: "/account", cookies: [blankAccountDeletionSessionTokenCookie] };
  }
  if (accountDeletionSession.identityVerified) {
    return { redirect: "/delete-account/confirm", cookies: [] };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankAuthSessionTokenCookie(server),
          blankAccountDeletionSessionTokenCookie,
        ],
      };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }

  return {
    data: { accountDeletionSessionToken, userEmailAddress: user.emailAddress },
    cookies: [],
  };
}

export async function deleteAccountConfirmPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ accountDeletionSessionToken: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }
  const blankAccountDeletionSessionTokenCookie = createBlankSessionTokenCookie(
    accountDeletionSessionTokenCookieName,
    server.https(),
  );
  const result = await getRequestAccountDeletionSession(server, request);
  if (result === null) {
    return { redirect: "/account", cookies: [blankAccountDeletionSessionTokenCookie] };
  }
  const [accountDeletionSession, accountDeletionSessionToken] = result;
  if (accountDeletionSession.authSessionId !== authSession.id) {
    return { redirect: "/account", cookies: [blankAccountDeletionSessionTokenCookie] };
  }
  if (!accountDeletionSession.identityVerified) {
    return { redirect: "/verify-identity", cookies: [] };
  }

  return { data: { accountDeletionSessionToken }, cookies: [] };
}

async function getRequestPasswordUpdateSession(server: Server, request: Request) {
  try {
    return await validateRequestPasswordUpdateSessionToken(server, request);
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return null;
    }
    throw new Error(`failed to validate request password update session token: ${String(error)}`);
  }
}

async function getRequestPasswordResetSession(server: Server, request: Request) {
  try {
    return await validateRequestPasswordResetToken(server, request);
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return null;
    }
    throw new Error(`failed to validate request password reset session token: ${String(error)}`);
  }
}

export async function updatePasswordVerifyPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passwordUpdateSessionToken: string; userEmailAddress: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }

  const result = await getRequestPasswordUpdateSession(server, request);
  if (result === null) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(passwordUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [passwordUpdateSession, passwordUpdateSessionToken] = result;

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(passwordUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }

  if (passwordUpdateSession.userIdentityVerified) {
    return { redirect: "/update-password/set-new-password", cookies: [] };
  }

  let user;
  try {
    user = await getUser(server, authSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/sign-in",
        cookies: [
          createBlankAuthSessionTokenCookie(server),
          createBlankSessionTokenCookie(passwordUpdateSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }

  return { data: { passwordUpdateSessionToken, userEmailAddress: user.emailAddress }, cookies: [] };
}

export async function updatePasswordSetNewPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passwordUpdateSessionToken: string }>> {
  const authSession = await getRequestAuthSession(server, request);
  if (authSession === null) {
    return { redirect: "/sign-in", cookies: [createBlankAuthSessionTokenCookie(server)] };
  }

  const result = await getRequestPasswordUpdateSession(server, request);
  if (result === null) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(passwordUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }
  const [passwordUpdateSession, passwordUpdateSessionToken] = result;

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return {
      redirect: "/account",
      cookies: [
        createBlankSessionTokenCookie(passwordUpdateSessionTokenCookieName, server.https()),
      ],
    };
  }

  if (!passwordUpdateSession.userIdentityVerified) {
    return { redirect: "/update-password/verify-password", cookies: [] };
  }

  return { data: { passwordUpdateSessionToken }, cookies: [] };
}

export async function resetPasswordPage(): Promise<PageResult<{}>> {
  return { data: {}, cookies: [] };
}

export async function resetPasswordVerifyEmailCodePage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passwordResetSessionToken: string; userEmailAddress: string }>> {
  const result = await getRequestPasswordResetSession(server, request);
  if (result === null) {
    return {
      redirect: "/reset-password",
      cookies: [createBlankSessionTokenCookie(passwordResetSessionTokenCookieName, server.https())],
    };
  }
  const [passwordResetSession, passwordResetSessionToken] = result;

  if (passwordResetSession.userIdentityVerified) {
    return { redirect: "/reset-password/set-new-password", cookies: [] };
  }

  let userEmailAddress: string;
  try {
    userEmailAddress = await getPasswordResetUserEmailAddress(server, passwordResetSession.id);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/reset-password",
        cookies: [
          createBlankSessionTokenCookie(passwordResetSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(`failed to get password reset user email address: ${String(error)}`);
  }

  return { data: { passwordResetSessionToken, userEmailAddress }, cookies: [] };
}

export async function resetPasswordSetNewPasswordPage(
  server: Server,
  request: Request,
): Promise<PageResult<{ passwordResetSessionToken: string; userEmailAddress: string }>> {
  const result = await getRequestPasswordResetSession(server, request);
  if (result === null) {
    return {
      redirect: "/reset-password",
      cookies: [createBlankSessionTokenCookie(passwordResetSessionTokenCookieName, server.https())],
    };
  }
  const [passwordResetSession, passwordResetSessionToken] = result;

  if (!passwordResetSession.userIdentityVerified) {
    return { redirect: "/reset-password/verify-email-code", cookies: [] };
  }

  let user;
  try {
    user = await getUser(server, passwordResetSession.userId);
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return {
        redirect: "/reset-password",
        cookies: [
          createBlankSessionTokenCookie(passwordResetSessionTokenCookieName, server.https()),
        ],
      };
    }
    throw new Error(`failed to get user: ${String(error)}`);
  }

  return { data: { passwordResetSessionToken, userEmailAddress: user.emailAddress }, cookies: [] };
}
