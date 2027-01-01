import {
  type Browser,
  createAccountRecoveryPasskeyCredential,
  createPasskeyRegistrationCredential,
  createSignupPasskeyCredential,
  expectOk,
  generateRecoveryCodes,
  signUp,
  type TestApp,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress
} from "./app"
import {
  createPasskey,
  type CredentialOptions,
  type PasskeyCredential,
  type SignatureOptions,
  type TestPasskey
} from "./passkey"

const otherEmailAddress = "other@example.com"

// Every way to add a passkey, up to where the browser makes it.
export interface Registration {
  browser: Browser
  createCredential(passkey: TestPasskey, options?: CredentialOptions): Promise<PasskeyCredential>
  setCredential(credential: PasskeyCredential): Promise<string>
  complete(): Promise<string>
}

export const registrations: [string, (app: TestApp) => Promise<Registration>][] = [
  [
    "a sign-up",
    async (app) => {
      const browser = app.openBrowser()
      await verifySignupEmailAddress(app, browser, otherEmailAddress)

      return {
        browser,
        createCredential: (passkey, options) =>
          createSignupPasskeyCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_signup_passkey_webauthn_credential", credential),
        complete: () => browser.run("set_signup_passkey_name", { passkeyName: "Copy" })
      }
    }
  ],
  [
    "a signed-in user",
    async (app) => {
      const browser = app.openBrowser()
      await signUp(app, browser, { emailAddress: otherEmailAddress })
      await expectOk(browser.run("start_passkey_registration"))
      await verifyIdentityWithEmailCode(app, browser)

      return {
        browser,
        createCredential: (passkey, options) =>
          createPasskeyRegistrationCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_passkey_registration_passkey_webauthn_credential", credential),
        complete: () =>
          browser.run("set_passkey_registration_passkey_name", { passkeyName: "Copy" })
      }
    }
  ],
  [
    "an account recovery",
    async (app) => {
      const { browser } = await startAccountRecovery(app)

      return {
        browser,
        createCredential: (passkey, options) =>
          createAccountRecoveryPasskeyCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_account_recovery_passkey_webauthn_credential", credential),
        complete: () => browser.run("set_account_recovery_passkey_name", { passkeyName: "Copy" })
      }
    }
  ]
]

export async function startAccountRecovery(
  app: TestApp
): Promise<{ browser: Browser; passkey: TestPasskey; userId: string }> {
  const owner = app.openBrowser()
  const passkey = createPasskey()
  const userId = await signUp(app, owner, { emailAddress: otherEmailAddress, passkey })
  const [recoveryCode] = await generateRecoveryCodes(app, owner, passkey)
  await updatePasskeyOnly(app, owner, passkey, true)
  const browser = app.openBrowser()
  await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCode! }))
  return { browser, passkey, userId }
}

export async function verifyAccountRecoveryPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey,
  options?: SignatureOptions
): Promise<string> {
  const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
    browser.openPage()
  )

  const { webauthnCredentialId: _, ...signature } = passkey.sign(
    accountRecoverySession.passkeyVerificationChallenge,
    options
  )

  return await browser.run("verify_account_recovery_passkey_webauthn_signature", signature)
}
