import type { Auth } from "./index"
import { type FieldOf, fields, select } from "./public_results"
import {
  InvalidAccountDeletionSessionTokenError,
  validateRequestAccountDeletionSessionToken
} from "./account_deletion"
import {
  type ApplicationAction,
  checkApplicationActionRequest,
  completeApplicationAction,
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError,
  startApplicationAction,
  validateRequestApplicationActionSessionToken
} from "./application_action"
import {
  deleteAllSessions,
  deleteUserSessions,
  getUserSessions,
  InvalidSessionTokenError,
  validateRequestSessionToken
} from "./session"
import {
  checkJWKSOptions,
  resolveSessionJWTCall,
  checkSessionJWTOptions,
  createSessionJWT,
  getJWKS,
  InvalidSessionJWTError,
  validateSessionJWT,
  validateRequestSessionJWT
} from "./session_jwt"
import { getDeviceSessions } from "./device_session"
import {
  InvalidSessionDeletionSessionTokenError,
  validateRequestSessionDeletionSessionToken
} from "./session_deletion"
import {
  InvalidEmailAddressUpdateSessionTokenError,
  validateRequestEmailAddressUpdateSessionToken
} from "./email_address_update"
import {
  InvalidEmailCodeSigninSessionTokenError,
  validateRequestEmailCodeSigninSessionToken,
  getEmailCodeSigninSessionUserEmailAddress
} from "./email_code_signin"
import { ItemNotFoundError } from "./errors"
import {
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken,
  getIdentityVerificationSessionUserEmailAddress
} from "./identity_verification"
import { getIdentityVerificationSessionUserPhoneNumber } from "./identity_verification_phone"
import { logRouteInternalError } from "./logging"
import { getPasskey, getUserPasskeyCount, getUserPasskeys } from "./passkey"
import {
  InvalidPasskeyDeletionSessionTokenError,
  validateRequestPasskeyDeletionSessionToken
} from "./passkey_deletion"
import {
  InvalidPasskeyRegistrationSessionTokenError,
  validateRequestPasskeyRegistrationSessionToken
} from "./passkey_registration"
import { createPasskeySigninAttempt, createPasskeySigninAttemptToken } from "./passkey_signin"
import {
  getOAuthAccessToken,
  getOAuthAccount,
  getOAuthUser,
  getUserOAuthAccounts,
  InvalidOAuthAccessTokenError
} from "./oauth_account"
import {
  InvalidOAuthAccountConnectionSessionTokenError,
  validateRequestOAuthAccountConnectionSessionToken
} from "./oauth_account_connection"
import {
  InvalidOAuthAccountDisconnectionSessionTokenError,
  validateRequestOAuthAccountDisconnectionSessionToken
} from "./oauth_account_disconnection"
import {
  InvalidOAuthSigninSessionTokenError,
  validateRequestOAuthSigninSessionToken
} from "./oauth_signin"
import {
  InvalidPasswordResetTokenError,
  validateRequestPasswordResetToken,
  getPasswordResetUserEmailAddress,
  getPasswordResetUserPhoneNumber
} from "./password_reset"
import {
  InvalidPasswordUpdateSessionTokenError,
  validateRequestPasswordUpdateSessionToken
} from "./password_update"
import {
  InvalidPhoneCodeSigninSessionTokenError,
  validateRequestPhoneCodeSigninSessionToken,
  getPhoneCodeSigninSessionUserPhoneNumber
} from "./phone_code_signin"
import {
  InvalidPhoneNumberUpdateSessionTokenError,
  validateRequestPhoneNumberUpdateSessionToken
} from "./phone_number_update"
import {
  InvalidAccountRecoverySessionTokenError,
  validateRequestAccountRecoverySessionToken
} from "./account_recovery"
import {
  InvalidUsernameUpdateSessionTokenError,
  validateRequestUsernameUpdateSessionToken
} from "./username_update"
import {
  InvalidPasskeyOnlyUpdateSessionTokenError,
  validateRequestPasskeyOnlyUpdateSessionToken
} from "./passkey_only_update"
import {
  InvalidRecoveryCodeGenerationSessionTokenError,
  validateRequestRecoveryCodeGenerationSessionToken
} from "./recovery_code_generation"
import {
  InvalidTwoFactorVerificationSessionTokenError,
  validateRequestTwoFactorVerificationSessionToken
} from "./two_factor_verification"
import {
  InvalidTwoFactorRegistrationSessionTokenError,
  validateRequestTwoFactorRegistrationSessionToken
} from "./two_factor_registration"
import {
  InvalidTwoFactorDeletionSessionTokenError,
  validateRequestTwoFactorDeletionSessionToken
} from "./two_factor_deletion"
import { generateItemId, generateLongItemId } from "./random"
import { getUserRecoveryCodeCount } from "./recovery_code"
import { getUserTwoFactorMethods } from "./two_factor"
import { handleRequest } from "./routes"
import {
  clearDataBackgroundJob,
  createServer,
  getClientIPAddress,
  getWebauthnAuthenticatorName,
  type Server,
  type SharedServer
} from "./server"
import { InvalidSignupSessionTokenError, validateRequestSignupSessionToken } from "./signup"
import { getUser } from "./user"

const expectedErrors = [
  ItemNotFoundError,
  IdentityNotVerifiedError,
  InvalidAccountDeletionSessionTokenError,
  InvalidApplicationActionSessionTokenError,
  InvalidSessionDeletionSessionTokenError,
  InvalidSessionJWTError,
  InvalidSessionTokenError,
  InvalidEmailAddressUpdateSessionTokenError,
  InvalidEmailCodeSigninSessionTokenError,
  InvalidIdentityVerificationSessionTokenError,
  InvalidOAuthAccessTokenError,
  InvalidOAuthAccountConnectionSessionTokenError,
  InvalidOAuthAccountDisconnectionSessionTokenError,
  InvalidOAuthSigninSessionTokenError,
  InvalidPasskeyDeletionSessionTokenError,
  InvalidPasskeyRegistrationSessionTokenError,
  InvalidPasswordResetTokenError,
  InvalidPasswordUpdateSessionTokenError,
  InvalidPhoneCodeSigninSessionTokenError,
  InvalidPhoneNumberUpdateSessionTokenError,
  InvalidAccountRecoverySessionTokenError,
  InvalidUsernameUpdateSessionTokenError,
  InvalidPasskeyOnlyUpdateSessionTokenError,
  InvalidRecoveryCodeGenerationSessionTokenError,
  InvalidTwoFactorVerificationSessionTokenError,
  InvalidTwoFactorRegistrationSessionTokenError,
  InvalidTwoFactorDeletionSessionTokenError,
  InvalidSignupSessionTokenError
]

// The methods of a server that already has its options, so the CLI can use the same one for the tables.
export function createAuthMethods(shared: SharedServer): Auth {
  async function run<T>(name: string, promise: Promise<T>, request?: Request): Promise<T> {
    try {
      return await promise
    } catch (error) {
      if (expectedErrors.some((expectedError) => error instanceof expectedError)) {
        throw error
      }

      const requestId = generateLongItemId()
      const clientIPAddress = request === undefined ? "" : getClientIPAddress(shared, request)
      logRouteInternalError(shared, requestId, clientIPAddress, name, String(error))
      throw new Error(`unexpected error (request ID: ${requestId})`)
    }
  }

  function validateRequest<T>(
    name: string,
    validate: (server: Server, request: Request) => Promise<T>
  ): (request: Request) => Promise<T> {
    return (request) =>
      run(
        name,
        createServer(shared, request).then((server) => validate(server, request)),
        request
      )
  }

  // Each validator returns the original token alongside the session for the app.
  type SessionResult<K extends string, S> = Record<K, S> & Record<`${K}Token`, string>

  function validateSessionRequest<
    K extends keyof typeof fields,
    T extends SessionResult<K, Record<FieldOf<K>, unknown>>
  >(name: string, validate: (server: Server, request: Request) => Promise<T>, key: K) {
    return validateRequest(name, async (server, request) => {
      const result = await validate(server, request)
      const token = `${key}Token` as const
      const session = select<T[K], FieldOf<K>>(result[key], fields[key])
      return {
        [key]: session,
        [token]: result[token]
      } as SessionResult<K, typeof session>
    })
  }

  async function runApplicationAction<T>(
    name: string,
    request: Request,
    operation: ApplicationAction,
    handle: (server: Server, request: Request, operation: ApplicationAction) => Promise<T>
  ): Promise<T> {
    const server = await createServer(shared, request)
    // Outside of run, so the message reaches whoever is writing the call.
    checkApplicationActionRequest(server, request, operation)
    return await run(name, handle(server, request, operation), request)
  }

  return {
    handleRequest: ({ request }) => handleRequest(shared, request),
    cleanDatabase: () => clearDataBackgroundJob(shared),
    validateRequestAccountDeletionSessionToken: validateSessionRequest(
      "validateRequestAccountDeletionSessionToken",
      validateRequestAccountDeletionSessionToken,
      "accountDeletionSession"
    ),
    validateRequestApplicationActionSessionToken: validateSessionRequest(
      "validateRequestApplicationActionSessionToken",
      validateRequestApplicationActionSessionToken,
      "applicationActionSession"
    ),
    validateRequestSessionDeletionSessionToken: validateSessionRequest(
      "validateRequestSessionDeletionSessionToken",
      validateRequestSessionDeletionSessionToken,
      "sessionDeletionSession"
    ),
    validateRequestSessionToken: validateSessionRequest(
      "validateRequestSessionToken",
      validateRequestSessionToken,
      "session"
    ),
    async validateRequestSessionJWT(request) {
      // Outside of run, so the message reaches whoever is writing the call.
      checkSessionJWTOptions(shared)
      return await validateRequest("validateRequestSessionJWT", validateRequestSessionJWT)(request)
    },
    async createSessionJWT(session, input) {
      const call = resolveSessionJWTCall("createSessionJWT", shared, input)
      return await run("createSessionJWT", createSessionJWT(call, session, input))
    },
    async validateSessionJWT(jwt, options) {
      const call = resolveSessionJWTCall("validateSessionJWT", shared, options)
      return await run("validateSessionJWT", validateSessionJWT(call, jwt))
    },
    async getJWKS() {
      checkJWKSOptions(shared)
      return await run("getJWKS", getJWKS(shared))
    },
    validateRequestEmailAddressUpdateSessionToken: validateSessionRequest(
      "validateRequestEmailAddressUpdateSessionToken",
      validateRequestEmailAddressUpdateSessionToken,
      "emailAddressUpdateSession"
    ),
    validateRequestEmailCodeSigninSessionToken: validateSessionRequest(
      "validateRequestEmailCodeSigninSessionToken",
      validateRequestEmailCodeSigninSessionToken,
      "emailCodeSigninSession"
    ),
    validateRequestPhoneNumberUpdateSessionToken: validateSessionRequest(
      "validateRequestPhoneNumberUpdateSessionToken",
      validateRequestPhoneNumberUpdateSessionToken,
      "phoneNumberUpdateSession"
    ),
    validateRequestPhoneCodeSigninSessionToken: validateSessionRequest(
      "validateRequestPhoneCodeSigninSessionToken",
      validateRequestPhoneCodeSigninSessionToken,
      "phoneCodeSigninSession"
    ),
    validateRequestIdentityVerificationSessionToken: validateSessionRequest(
      "validateRequestIdentityVerificationSessionToken",
      validateRequestIdentityVerificationSessionToken,
      "identityVerificationSession"
    ),
    validateRequestOAuthAccountConnectionSessionToken: validateSessionRequest(
      "validateRequestOAuthAccountConnectionSessionToken",
      validateRequestOAuthAccountConnectionSessionToken,
      "oauthAccountConnectionSession"
    ),
    validateRequestOAuthAccountDisconnectionSessionToken: validateSessionRequest(
      "validateRequestOAuthAccountDisconnectionSessionToken",
      validateRequestOAuthAccountDisconnectionSessionToken,
      "oauthAccountDisconnectionSession"
    ),
    validateRequestOAuthSigninSessionToken: validateSessionRequest(
      "validateRequestOAuthSigninSessionToken",
      validateRequestOAuthSigninSessionToken,
      "oauthSigninSession"
    ),
    validateRequestPasskeyDeletionSessionToken: validateSessionRequest(
      "validateRequestPasskeyDeletionSessionToken",
      validateRequestPasskeyDeletionSessionToken,
      "passkeyDeletionSession"
    ),
    validateRequestPasskeyRegistrationSessionToken: validateSessionRequest(
      "validateRequestPasskeyRegistrationSessionToken",
      validateRequestPasskeyRegistrationSessionToken,
      "passkeyRegistrationSession"
    ),
    validateRequestPasswordResetToken: validateSessionRequest(
      "validateRequestPasswordResetToken",
      validateRequestPasswordResetToken,
      "passwordResetSession"
    ),
    validateRequestPasswordUpdateSessionToken: validateSessionRequest(
      "validateRequestPasswordUpdateSessionToken",
      validateRequestPasswordUpdateSessionToken,
      "passwordUpdateSession"
    ),
    validateRequestSignupSessionToken: validateSessionRequest(
      "validateRequestSignupSessionToken",
      validateRequestSignupSessionToken,
      "signupSession"
    ),
    validateRequestAccountRecoverySessionToken: validateSessionRequest(
      "validateRequestAccountRecoverySessionToken",
      validateRequestAccountRecoverySessionToken,
      "accountRecoverySession"
    ),
    validateRequestUsernameUpdateSessionToken: validateSessionRequest(
      "validateRequestUsernameUpdateSessionToken",
      validateRequestUsernameUpdateSessionToken,
      "usernameUpdateSession"
    ),
    validateRequestPasskeyOnlyUpdateSessionToken: validateSessionRequest(
      "validateRequestPasskeyOnlyUpdateSessionToken",
      validateRequestPasskeyOnlyUpdateSessionToken,
      "passkeyOnlyUpdateSession"
    ),
    validateRequestRecoveryCodeGenerationSessionToken: validateSessionRequest(
      "validateRequestRecoveryCodeGenerationSessionToken",
      validateRequestRecoveryCodeGenerationSessionToken,
      "recoveryCodeGenerationSession"
    ),
    validateRequestTwoFactorVerificationSessionToken: validateSessionRequest(
      "validateRequestTwoFactorVerificationSessionToken",
      validateRequestTwoFactorVerificationSessionToken,
      "twoFactorVerificationSession"
    ),
    validateRequestTwoFactorRegistrationSessionToken: validateSessionRequest(
      "validateRequestTwoFactorRegistrationSessionToken",
      validateRequestTwoFactorRegistrationSessionToken,
      "twoFactorRegistrationSession"
    ),
    validateRequestTwoFactorDeletionSessionToken: validateSessionRequest(
      "validateRequestTwoFactorDeletionSessionToken",
      validateRequestTwoFactorDeletionSessionToken,
      "twoFactorDeletionSession"
    ),
    startApplicationAction: async (request, { action, operationId = generateItemId() }) =>
      await runApplicationAction(
        "startApplicationAction",
        request,
        { action, operationId },
        startApplicationAction
      ),
    completeApplicationAction: (request, operation) =>
      runApplicationAction(
        "completeApplicationAction",
        request,
        operation,
        completeApplicationAction
      ),
    getUser: (userId) =>
      run(
        "getUser",
        getUser(shared, userId).then((user) => select(user, fields.user))
      ),
    getUserSessions: (userId) => run("getUserSessions", getUserSessions(shared, userId)),
    getDeviceSessions: validateRequest("getDeviceSessions", getDeviceSessions),
    deleteUserSessions: (userId) => run("deleteUserSessions", deleteUserSessions(shared, userId)),
    deleteAllSessions: () => run("deleteAllSessions", deleteAllSessions(shared)),
    getUserPasskeys: (userId) =>
      run(
        "getUserPasskeys",
        getUserPasskeys(shared, userId).then((passkeys) =>
          passkeys.map((passkey) => select(passkey, fields.passkey))
        )
      ),
    getUserPasskeyCount: (userId) =>
      run("getUserPasskeyCount", getUserPasskeyCount(shared, userId)),
    getPasskey: (passkeyId) =>
      run(
        "getPasskey",
        getPasskey(shared, passkeyId).then((passkey) => select(passkey, fields.passkey))
      ),
    getUserRecoveryCodeCount: (userId) =>
      run("getUserRecoveryCodeCount", getUserRecoveryCodeCount(shared, userId)),
    getUserTwoFactorMethods: (userId) =>
      run("getUserTwoFactorMethods", getUserTwoFactorMethods(shared, userId)),
    getUserOAuthAccounts: (userId) =>
      run("getUserOAuthAccounts", getUserOAuthAccounts(shared, userId)),
    getOAuthAccount: (oauthAccountId) =>
      run("getOAuthAccount", getOAuthAccount(shared, oauthAccountId)),
    getOAuthAccessToken: (oauthAccountId) =>
      run("getOAuthAccessToken", getOAuthAccessToken(shared, oauthAccountId)),
    getOAuthUser: (oauthAccountId) => run("getOAuthUser", getOAuthUser(shared, oauthAccountId)),
    getEmailCodeSigninSessionUserEmailAddress: (emailCodeSigninSessionId) =>
      run(
        "getEmailCodeSigninSessionUserEmailAddress",
        getEmailCodeSigninSessionUserEmailAddress(shared, emailCodeSigninSessionId)
      ),
    getIdentityVerificationSessionUserEmailAddress: (identityVerificationSessionId) =>
      run(
        "getIdentityVerificationSessionUserEmailAddress",
        getIdentityVerificationSessionUserEmailAddress(shared, identityVerificationSessionId)
      ),
    getPasswordResetUserEmailAddress: (passwordResetSessionId) =>
      run(
        "getPasswordResetUserEmailAddress",
        getPasswordResetUserEmailAddress(shared, passwordResetSessionId)
      ),
    getPhoneCodeSigninSessionUserPhoneNumber: (phoneCodeSigninSessionId) =>
      run(
        "getPhoneCodeSigninSessionUserPhoneNumber",
        getPhoneCodeSigninSessionUserPhoneNumber(shared, phoneCodeSigninSessionId)
      ),
    getIdentityVerificationSessionUserPhoneNumber: (identityVerificationSessionId) =>
      run(
        "getIdentityVerificationSessionUserPhoneNumber",
        getIdentityVerificationSessionUserPhoneNumber(shared, identityVerificationSessionId)
      ),
    getPasswordResetUserPhoneNumber: (passwordResetSessionId) =>
      run(
        "getPasswordResetUserPhoneNumber",
        getPasswordResetUserPhoneNumber(shared, passwordResetSessionId)
      ),
    getWebauthnAuthenticatorName,
    async createPasskeySigninAttempt() {
      // Outside of run, so the message reaches whoever is writing the call.
      if (!shared.authMethods.passkey) {
        throw new Error("createPasskeySigninAttempt needs the passkey option")
      }

      const attempt = await run("createPasskeySigninAttempt", createPasskeySigninAttempt(shared))
      return { ...attempt, id: createPasskeySigninAttemptToken(attempt) }
    }
  }
}
