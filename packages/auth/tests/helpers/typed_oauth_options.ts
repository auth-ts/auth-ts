import { type AuthDatabase, createAuth, type OAuthProvider } from "../../src/index"
import { createAuthClient } from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase
declare const google: OAuthProvider
declare const github: OAuthProvider
declare const flag: boolean

const send = async (): Promise<void> => {}

const emailAddress = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
  sendIdentityVerificationEmailCode: send
}

const password = { sendPasswordResetEmailCodeEmail: send }
const signinCode = { sendSigninEmailCode: send }
const off = { google: { ...google, enabled: false } } as const

export const turnedOff = (): void => {
  // @ts-expect-error nobody can sign in
  createAuth({ database, oauth: { google: { ...google, enabled: false } } })

  // @ts-expect-error nobody can sign in
  createAuth({
    database,
    oauth: { google: { ...google, enabled: false }, github: { ...github, enabled: false } }
  })

  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: { ...off, ...(flag && { github: off.google }) } })
  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: { ...(flag && off) } })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, emailAddress, passkey: {}, oauth: off })
  // @ts-expect-error passwords are off too
  createAuth({ database, emailAddress, password: { ...password, enabled: false }, oauth: off })
}

export const canSignIn = (
  providers: Record<string, OAuthProvider>,
  either: { google: OAuthProvider } | { github: OAuthProvider }
): void => {
  createAuth({ database, oauth: { google: { ...google, enabled: true } } })
  createAuth({ database, oauth: { google: { ...google, enabled: false }, github } })
  createAuth({ database, oauth: { google: { ...google, enabled: flag } } })

  createAuth({
    database,
    oauth: { google: { ...google, enabled: false }, ...(flag && { github }) }
  })

  createAuth({ database, oauth: { ...(flag && { github }) } })
  createAuth({ database, oauth: providers })
  createAuth({ database, oauth: either })
  createAuth({ database, emailAddress, signinCode, oauth: off })
  // People can still see and disconnect the accounts they connected.
  const auth = createAuth({ database, emailAddress, password, oauth: off })
  void createAuthClient<typeof auth>().sendAction("sign_in", { emailAddress: "a", password: "a" })

  void createAuthClient<typeof auth>().sendAction("start_oauth_account_disconnection", {
    oauthAccountId: "a"
  })
}

export const providerWrapper = <Provider extends OAuthProvider>(provider: Provider): void => {
  createAuth({ database, oauth: { google: provider } })
  createAuth({ database, oauth: { google: { ...provider, enabled: flag } } })
}

export const providersWrapper = <Providers extends Record<string, OAuthProvider>>(
  oauth: Providers
): void => {
  createAuth({ database, oauth })
}
