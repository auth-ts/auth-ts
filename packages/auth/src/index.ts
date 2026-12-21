import { createAuthSessionTokenCookie } from "./auth_session"
import { logRouteInternalError } from "./logging"
import type { PageResult } from "./routes"
import * as routes from "./routes"
import type { AuthOptions, Server } from "./server"
import {
  clearDataBackgroundJob,
  createServer,
  createSharedServer,
  getRequestContext
} from "./server"

export type { AuthOptions } from "./server"
export type { DatabaseAdapter, DatabaseStatement } from "./database"
export type { SendEmail } from "./email"
export type { LoggingOptions } from "./logging"
export type { PageResult } from "./routes"

type PageLoader<T> = (request: Request) => Promise<PageResult<T>>

type PageLoaderOf<F> = F extends (server: Server, request: Request) => Promise<PageResult<infer T>>
  ? PageLoader<T>
  : never

export interface Auth {
  handleRequest(request: Request): Promise<Response | null>
  clearData(): Promise<void>
  pages: {
    home: PageLoaderOf<typeof routes.homePage>
    signUp: PageLoaderOf<typeof routes.signUpPage>
    signUpVerifyEmailAddress: PageLoaderOf<typeof routes.signUpVerifyEmailAddressPage>
    signUpRegisterPasskey: PageLoaderOf<typeof routes.signUpRegisterPasskeyPage>
    signUpRegisterPasskeySetPasskeyName: PageLoaderOf<
      typeof routes.signUpRegisterPasskeySetPasskeyNamePage
    >
    signUpSetPassword: PageLoaderOf<typeof routes.signUpSetPasswordPage>
    account: PageLoaderOf<typeof routes.accountPage>
    signIn: PageLoaderOf<typeof routes.signInPage>
    signInVerifyEmailCode: PageLoaderOf<typeof routes.signInVerifyEmailCodePage>
    verifyIdentity: PageLoaderOf<typeof routes.verifyIdentityPage>
    verifyIdentityVerifyEmailCode: PageLoaderOf<typeof routes.verifyIdentityVerifyEmailCodePage>
    updateEmailAddressVerifyPassword: PageLoaderOf<
      typeof routes.updateEmailAddressVerifyPasswordPage
    >
    updateEmailAddressSetNewEmailAddress: PageLoaderOf<
      typeof routes.updateEmailAddressSetNewEmailAddressPage
    >
    updateEmailAddressVerifyNewEmailAddress: PageLoaderOf<
      typeof routes.updateEmailAddressVerifyNewEmailAddressPage
    >
    registerPasskeyCreatePasskey: PageLoaderOf<typeof routes.registerPasskeyCreatePasskeyPage>
    registerPasskeySetPasskeyName: PageLoaderOf<typeof routes.registerPasskeySetPasskeyNamePage>
    deletePasskeyConfirm: PageLoaderOf<typeof routes.deletePasskeyConfirmPage>
    deleteAccountVerifyPassword: PageLoaderOf<typeof routes.deleteAccountVerifyPasswordPage>
    deleteAccountConfirm: PageLoaderOf<typeof routes.deleteAccountConfirmPage>
    updatePasswordVerifyPassword: PageLoaderOf<typeof routes.updatePasswordVerifyPasswordPage>
    updatePasswordSetNewPassword: PageLoaderOf<typeof routes.updatePasswordSetNewPasswordPage>
    resetPassword: PageLoaderOf<typeof routes.resetPasswordPage>
    resetPasswordVerifyEmailCode: PageLoaderOf<typeof routes.resetPasswordVerifyEmailCodePage>
    resetPasswordSetNewPassword: PageLoaderOf<typeof routes.resetPasswordSetNewPasswordPage>
  }
}

function hasAuthSessionToken(data: unknown): data is { authSessionToken: string } {
  return typeof data === "object" && data !== null && "authSessionToken" in data
}

export function createAuth(options: AuthOptions): Auth {
  const shared = createSharedServer(options)

  function page<T>(
    routeName: string,
    loader: (server: Server, request: Request) => Promise<PageResult<T>>
  ): PageLoader<T> {
    return async (request) => {
      try {
        const server = await createServer(shared, request)
        const result = await loader(server, request)
        if ("data" in result && hasAuthSessionToken(result.data)) {
          result.cookies.push(createAuthSessionTokenCookie(server, result.data.authSessionToken))
        }
        return result
      } catch (error) {
        const context = getRequestContext(shared, request)
        logRouteInternalError(shared, context, routeName, String(error))
        throw new Error(`unexpected error (request ID: ${context.requestId})`)
      }
    }
  }

  return {
    handleRequest: (request) => routes.handleRequest(shared, request),
    clearData: () => clearDataBackgroundJob(shared),
    pages: {
      home: page("home_page", routes.homePage),
      signUp: page("sign_up_page", routes.signUpPage),
      signUpVerifyEmailAddress: page(
        "sign_up_verify_email_address_page",
        routes.signUpVerifyEmailAddressPage
      ),
      signUpRegisterPasskey: page(
        "sign_up_register_passkey_page",
        routes.signUpRegisterPasskeyPage
      ),
      signUpRegisterPasskeySetPasskeyName: page(
        "sign_up_register_passkey_set_passkey_name_page",
        routes.signUpRegisterPasskeySetPasskeyNamePage
      ),
      signUpSetPassword: page("sign_up_set_password_page", routes.signUpSetPasswordPage),
      account: page("account_page", routes.accountPage),
      signIn: page("sign_in_page", routes.signInPage),
      signInVerifyEmailCode: page(
        "sign_in_verify_email_code_page",
        routes.signInVerifyEmailCodePage
      ),
      verifyIdentity: page("verify_identity_page", routes.verifyIdentityPage),
      verifyIdentityVerifyEmailCode: page(
        "verify_identity_verify_email_code_page",
        routes.verifyIdentityVerifyEmailCodePage
      ),
      updateEmailAddressVerifyPassword: page(
        "update_email_address_verify_password_page",
        routes.updateEmailAddressVerifyPasswordPage
      ),
      updateEmailAddressSetNewEmailAddress: page(
        "update_email_address_set_new_email_address_page",
        routes.updateEmailAddressSetNewEmailAddressPage
      ),
      updateEmailAddressVerifyNewEmailAddress: page(
        "update_email_address_verify_new_email_address_page",
        routes.updateEmailAddressVerifyNewEmailAddressPage
      ),
      registerPasskeyCreatePasskey: page(
        "register_passkey_create_passkey_page",
        routes.registerPasskeyCreatePasskeyPage
      ),
      registerPasskeySetPasskeyName: page(
        "register_passkey_set_passkey_name_page",
        routes.registerPasskeySetPasskeyNamePage
      ),
      deletePasskeyConfirm: page("delete_passkey_confirm_page", routes.deletePasskeyConfirmPage),
      deleteAccountVerifyPassword: page(
        "delete_account_verify_password_page",
        routes.deleteAccountVerifyPasswordPage
      ),
      deleteAccountConfirm: page("delete_account_confirm_page", routes.deleteAccountConfirmPage),
      updatePasswordVerifyPassword: page(
        "update_password_verify_password_page",
        routes.updatePasswordVerifyPasswordPage
      ),
      updatePasswordSetNewPassword: page(
        "update_password_set_new_password_page",
        routes.updatePasswordSetNewPasswordPage
      ),
      resetPassword: page("reset_password_page", routes.resetPasswordPage),
      resetPasswordVerifyEmailCode: page(
        "reset_password_verify_email_code_page",
        routes.resetPasswordVerifyEmailCodePage
      ),
      resetPasswordSetNewPassword: page(
        "reset_password_set_new_password_page",
        routes.resetPasswordSetNewPasswordPage
      )
    }
  }
}
