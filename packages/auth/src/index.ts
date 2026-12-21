import type { PageResult } from "./routes";
import * as routes from "./routes";
import type { AuthOptions, Server } from "./server";
import { clearDataBackgroundJob, createServer, createSharedServer } from "./server";

export type { AuthOptions } from "./server";
export type { DatabaseAdapter, DatabaseStatement } from "./database";
export type { SendEmail } from "./email";
export type { LoggingOptions } from "./logging";
export type { PageResult } from "./routes";

type PageLoader<T> = (request: Request) => Promise<PageResult<T>>;

type PageLoaderOf<F> = F extends (server: Server, request: Request) => Promise<PageResult<infer T>>
  ? PageLoader<T>
  : never;

export interface Auth {
  handleRequest(request: Request): Promise<Response | null>;
  clearData(): Promise<void>;
  pages: {
    home: PageLoaderOf<typeof routes.homePage>;
    signUp: PageLoaderOf<typeof routes.signUpPage>;
    signUpVerifyEmailAddress: PageLoaderOf<typeof routes.signUpVerifyEmailAddressPage>;
    signUpRegisterPasskey: PageLoaderOf<typeof routes.signUpRegisterPasskeyPage>;
    signUpRegisterPasskeySetPasskeyName: PageLoaderOf<
      typeof routes.signUpRegisterPasskeySetPasskeyNamePage
    >;
    signUpSetPassword: PageLoaderOf<typeof routes.signUpSetPasswordPage>;
    account: PageLoaderOf<typeof routes.accountPage>;
    signIn: PageLoaderOf<typeof routes.signInPage>;
    signInVerifyEmailCode: PageLoaderOf<typeof routes.signInVerifyEmailCodePage>;
    verifyIdentity: PageLoaderOf<typeof routes.verifyIdentityPage>;
    verifyIdentityVerifyEmailCode: PageLoaderOf<typeof routes.verifyIdentityVerifyEmailCodePage>;
    updateEmailAddressVerifyPassword: PageLoaderOf<
      typeof routes.updateEmailAddressVerifyPasswordPage
    >;
    updateEmailAddressSetNewEmailAddress: PageLoaderOf<
      typeof routes.updateEmailAddressSetNewEmailAddressPage
    >;
    updateEmailAddressVerifyNewEmailAddress: PageLoaderOf<
      typeof routes.updateEmailAddressVerifyNewEmailAddressPage
    >;
    registerPasskeyCreatePasskey: PageLoaderOf<typeof routes.registerPasskeyCreatePasskeyPage>;
    registerPasskeySetPasskeyName: PageLoaderOf<typeof routes.registerPasskeySetPasskeyNamePage>;
    deletePasskeyConfirm: PageLoaderOf<typeof routes.deletePasskeyConfirmPage>;
    deleteAccountVerifyPassword: PageLoaderOf<typeof routes.deleteAccountVerifyPasswordPage>;
    deleteAccountConfirm: PageLoaderOf<typeof routes.deleteAccountConfirmPage>;
    updatePasswordVerifyPassword: PageLoaderOf<typeof routes.updatePasswordVerifyPasswordPage>;
    updatePasswordSetNewPassword: PageLoaderOf<typeof routes.updatePasswordSetNewPasswordPage>;
    resetPassword: PageLoaderOf<typeof routes.resetPasswordPage>;
    resetPasswordVerifyEmailCode: PageLoaderOf<typeof routes.resetPasswordVerifyEmailCodePage>;
    resetPasswordSetNewPassword: PageLoaderOf<typeof routes.resetPasswordSetNewPasswordPage>;
  };
}

export function createAuth(options: AuthOptions): Auth {
  const shared = createSharedServer(options);

  function page<T>(
    loader: (server: Server, request: Request) => Promise<PageResult<T>>,
  ): PageLoader<T> {
    return async (request) => loader(await createServer(shared, request), request);
  }

  return {
    handleRequest: (request) => routes.handleRequest(shared, request),
    clearData: () => clearDataBackgroundJob(shared),
    pages: {
      home: page(routes.homePage),
      signUp: page(routes.signUpPage),
      signUpVerifyEmailAddress: page(routes.signUpVerifyEmailAddressPage),
      signUpRegisterPasskey: page(routes.signUpRegisterPasskeyPage),
      signUpRegisterPasskeySetPasskeyName: page(routes.signUpRegisterPasskeySetPasskeyNamePage),
      signUpSetPassword: page(routes.signUpSetPasswordPage),
      account: page(routes.accountPage),
      signIn: page(routes.signInPage),
      signInVerifyEmailCode: page(routes.signInVerifyEmailCodePage),
      verifyIdentity: page(routes.verifyIdentityPage),
      verifyIdentityVerifyEmailCode: page(routes.verifyIdentityVerifyEmailCodePage),
      updateEmailAddressVerifyPassword: page(routes.updateEmailAddressVerifyPasswordPage),
      updateEmailAddressSetNewEmailAddress: page(routes.updateEmailAddressSetNewEmailAddressPage),
      updateEmailAddressVerifyNewEmailAddress: page(
        routes.updateEmailAddressVerifyNewEmailAddressPage,
      ),
      registerPasskeyCreatePasskey: page(routes.registerPasskeyCreatePasskeyPage),
      registerPasskeySetPasskeyName: page(routes.registerPasskeySetPasskeyNamePage),
      deletePasskeyConfirm: page(routes.deletePasskeyConfirmPage),
      deleteAccountVerifyPassword: page(routes.deleteAccountVerifyPasswordPage),
      deleteAccountConfirm: page(routes.deleteAccountConfirmPage),
      updatePasswordVerifyPassword: page(routes.updatePasswordVerifyPasswordPage),
      updatePasswordSetNewPassword: page(routes.updatePasswordSetNewPasswordPage),
      resetPassword: page(routes.resetPasswordPage),
      resetPasswordVerifyEmailCode: page(routes.resetPasswordVerifyEmailCodePage),
      resetPasswordSetNewPassword: page(routes.resetPasswordSetNewPasswordPage),
    },
  };
}
