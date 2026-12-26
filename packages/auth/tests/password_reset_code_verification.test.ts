import { beforeEach, describe, expect, test } from "vitest"
import {
  type Browser,
  createTestApp,
  expectOk,
  signUp,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { isWrite, runBefore } from "./helpers/steps"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"

const channels = [
  {
    channel: "email",
    identifier: { emailAddress },
    action: "verify_password_reset_email_code",
    incorrectCode: "incorrect_email_code",
    // The user has to verify this one as well.
    otherMethod: "phone_code",
    sameMethod: "email_code",
    verify: (app: TestApp, browser: Browser) =>
      browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      }),
    verifyWrongCode: (browser: Browser) =>
      browser.run("verify_password_reset_email_code", { emailCode: "A" })
  },
  {
    channel: "phone",
    identifier: { phoneNumber },
    action: "verify_password_reset_phone_code",
    incorrectCode: "incorrect_phone_code",
    otherMethod: "email_code",
    sameMethod: "phone_code",
    verify: (app: TestApp, browser: Browser) =>
      browser.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      }),
    verifyWrongCode: (browser: Browser) =>
      browser.run("verify_password_reset_phone_code", { phoneCode: "x" })
  }
] as const

const twoFactor: TestAppOptions["twoFactor"] = { methods: ["email_code", "phone_code"] }

describe.each(channels)("verifying the $channel code of a password reset", (channel) => {
  const { action } = channel

  // Saving takes one update without two-factor authentication, and a transaction with it.
  describe.each([
    { name: "without two-factor authentication", options: {} },
    { name: "with two-factor authentication", options: { twoFactor } }
  ])("$name", ({ options }) => {
    let app: TestApp
    let browser: Browser
    let cookies: Map<string, string>
    let resetId: string
    let verified: object

    beforeEach(async () => {
      app = await createTestApp({
        phoneNumber: true,
        logs: { actionResult: true, requestEvent: true },
        ...options
      })

      const userId = await signUp(app, app.openBrowser())
      await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
      browser = app.openBrowser()
      await expectOk(browser.run("start_password_reset", channel.identifier))
      cookies = new Map(browser.cookies)
      const [reset] = await app.database.query("SELECT id FROM verification")
      resetId = reset!.id as string

      verified = {
        type: "action_event",
        event: "password_reset_code_verified",
        tags: { passwordResetSessionId: resetId, userId, ...channel.identifier }
      }

      app.logs.length = 0
    })

    const errorResult = (errorCode: string) => ({ type: "action_error_result", action, errorCode })

    const isVerified = async () => {
      const [row] = await app.database.query(
        `SELECT identity_verified FROM verification WHERE id = '${resetId}'`
      )

      return Boolean(row!.identity_verified)
    }

    test("logs the right code once it is saved", async () => {
      let logsBeforeSaving: unknown[] | undefined

      const save = runBefore(
        (step) => isWrite(step, "verification"),
        async () => {
          logsBeforeSaving = [...app.logs]
        }
      )

      await expectOk(channel.verify(app, browser))
      expect(save.hasRun()).toBe(true)
      expect(logsBeforeSaving).toEqual([])
      expect(await isVerified()).toBe(true)
      expect(browser.cookies).toEqual(cookies)
      expect(app.logs).toMatchObject([verified, { type: "action_success_result", action }])
    })

    test("doesn't log a wrong code as verified", async () => {
      expect(await channel.verifyWrongCode(browser)).toBe(channel.incorrectCode)
      expect(await isVerified()).toBe(false)
      expect(browser.cookies).toEqual(cookies)

      expect(app.logs).toMatchObject([
        { type: "action_event", event: "password_reset_code_verification_failed" },
        errorResult(channel.incorrectCode)
      ])
    })

    test("doesn't log the right code if another request ended the reset", async () => {
      const save = runBefore(
        (step) => isWrite(step, "verification"),
        () => app.database.query("DELETE FROM verification")
      )

      expect(await channel.verify(app, browser)).toBe("conflict")
      expect(save.hasRun()).toBe(true)
      expect(browser.cookies).toEqual(cookies)
      expect(app.logs).toMatchObject([errorResult("conflict")])
    })

    test("doesn't log the right code if saving fails, until it is tried again", async () => {
      runBefore(
        (step) => isWrite(step, "verification"),
        () => Promise.reject(new Error("the database is down"))
      )

      expect(await channel.verify(app, browser)).toBe("unexpected_error")
      expect(await isVerified()).toBe(false)
      expect(browser.cookies).toEqual(cookies)

      expect(app.logs).toMatchObject([
        {
          type: "action_internal_error",
          action,
          message:
            "failed to set password reset session as user identity verified: Error: the database is down"
        },
        errorResult("unexpected_error")
      ])

      app.logs.length = 0
      await expectOk(channel.verify(app, browser))
      expect(app.logs).toMatchObject([verified, { type: "action_success_result", action }])
    })

    // The code was saved as verified before this went wrong.
    test("logs the right code if reading the user fails afterwards", async () => {
      let isSaved = false

      runBefore(
        (step) => {
          isSaved ||= isWrite(step, "verification")
          return isSaved && "findOne" in step && step.findOne === "user"
        },
        () => Promise.reject(new Error("the database is down"))
      )

      expect(await channel.verify(app, browser)).toBe("unexpected_error")
      expect(await isVerified()).toBe(true)

      expect(app.logs).toMatchObject([
        verified,
        { type: "action_internal_error", action },
        errorResult("unexpected_error")
      ])
    })

    if (options.twoFactor) {
      test("logs the right code once if a second step is required", async () => {
        await setTwoFactorMethods(app, [channel.otherMethod])
        expect(await channel.verify(app, browser)).toBe("two_factor_required")
        expect(await isVerified()).toBe(true)

        expect(app.logs).toMatchObject([
          verified,
          { type: "action_event", event: "two_factor_verification_started" },
          errorResult("two_factor_required")
        ])
      })

      test("logs the right code once if it is also the second step", async () => {
        await setTwoFactorMethods(app, [channel.sameMethod])
        await expectOk(channel.verify(app, browser))
        expect(app.logs).toMatchObject([verified, { type: "action_success_result", action }])
      })
    }
  })
})
