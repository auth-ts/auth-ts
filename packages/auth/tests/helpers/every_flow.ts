import { expect } from "vitest"
import { sessionTokenCookieNames } from "../../src/action_definitions"
import { encodeId } from "../../src/session_token"
import {
  type Browser,
  createPasskeySigninAttempt,
  expectOk,
  getSessionId,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  startPasskeyOnlyFlows,
  type TestApp
} from "./app"
import { setTwoFactorMethods } from "./two_factor"

// Signs up, and starts everything that has its own cookie. The app needs all of the options.
export async function startEveryFlow(
  app: TestApp,
  emailAddress: string,
  phoneNumber = "+14155550123"
): Promise<Browser> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { emailAddress })

  await app.database.query(
    `UPDATE "user" SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`
  )

  const oauthBrowser = app.openBrowser()
  expect(await signInWithOAuth(app, oauthBrowser, { id: emailAddress, emailAddress })).toBe("ok")
  await expectOk(oauthBrowser.run("sign_out"))
  const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)

  await expectOk(
    browser.run("start_oauth_account_disconnection", { oauthAccountId: oauthAccount!.id })
  )

  await expectOk(browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs }))
  await expectOk(browser.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))
  const passkeyId = await registerPasskey(app, browser)
  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  await startPasskeyOnlyFlows(app, browser, `user-${phoneNumber.slice(-3)}`)
  await expectOk(browser.run("start_passkey_registration"))
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("start_phone_number_update"))
  await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
  await startApplicationAction(app, browser, "a")
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_two_factor_registration"))
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "email_code" }))
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
  await setTwoFactorMethods(app, [])
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
  await expectOk(browser.run("start_signup", { emailAddress: `new-${emailAddress}` }))
  browser.cookies.delete(`__Host-session_token_${encodeId(getSessionId(browser))}`)

  const { id } = await createPasskeySigninAttempt(app, browser)

  expect([...browser.cookies.keys()].sort()).toEqual(
    [...Object.values(sessionTokenCookieNames), `passkey_signin_attempt_token_${encodeId(id)}`]
      .map((name) => `__Host-${name}`)
      .sort()
  )

  return browser
}
