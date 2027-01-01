import { createHash } from "node:crypto"
import { openAsBlob } from "node:fs"
import { PGlite, types } from "@electric-sql/pglite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { afterEach, describe, expect, inject, test, vi } from "vitest"
import { type DatabaseAdapter, DatabaseConstraintError } from "../src/database_adapter"
import { drizzleAdapter } from "../src/adapters/drizzle"
import {
  createAuth,
  InvalidSessionTokenError,
  InvalidOAuthAccessTokenError,
  type OAuthProvider
} from "../src/index"
import {
  decryptOAuthToken,
  encryptOAuthTokens,
  getOAuthEncryptionKeys
} from "../src/oauth_token_encryption"
import { DatabaseLimit, getClientIPAddressRateLimitKey } from "../src/ratelimit"
import { generateSQL } from "../src/schema"
import { Semaphore } from "../src/semaphore"
import { createSharedServer, getClientIPAddress } from "../src/server"
import { verifyUserPasswordStrength } from "../src/user"
import {
  credentialProtectionPolicyUndefined,
  credentialProtectionPolicyUserVerificationRequired,
  parseAuthenticatorData
} from "../src/webauthn/parse"
import {
  advanceTime,
  allMethodsWithOAuth,
  connectOAuthAccount,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  hour,
  minute,
  newPassword,
  oauthURLs,
  openCallback,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  totpEncryptionKey,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys,
  type TestDatabase
} from "./helpers/databases"
import { DocumentDatabase } from "./helpers/document_database"
import { createPasskey } from "./helpers/passkey"
import { createProviderServer } from "./helpers/provider"
import { getTOTP, getTOTPKey, verifyTwoFactorRegistration } from "./helpers/two_factor"

const decryptToken = (
  provider: OAuthProvider,
  token: string,
  providerUserId: string,
  tokenType: "access" | "refresh" = "access",
  providerName = "acme"
) =>
  decryptOAuthToken(
    getOAuthEncryptionKeys(providerName, provider),
    token,
    providerName,
    providerUserId,
    tokenType
  )

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const newPhoneNumber = "+14155550199"
const second = 1000

const openDatabases: TestDatabase[] = []
const closeCallbacks: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (openDatabases.length > 0) {
    await openDatabases.pop()!.close()
  }

  while (closeCallbacks.length > 0) {
    await closeCallbacks.pop()!()
  }
})

function buildAuthenticatorDataWithZeroCredentialId(relyingPartyId = "example.com"): string {
  const rpIdHash = createHash("sha256").update(relyingPartyId).digest()
  const flags = Buffer.from([0x01 | 0x04 | 0x40, 0, 0, 0, 0])
  const aaguid = Buffer.alloc(16)
  const credIdLen = Buffer.from([0, 0])

  const cosePublicKey = Buffer.from(
    createPasskey().createCredential().webauthnAuthenticatorData,
    "base64"
  ).subarray(55 + 16)

  return Buffer.concat([rpIdHash, flags, aaguid, credIdLen, cosePublicKey]).toString("base64")
}

function buildAuthenticatorDataWithExtensions(
  extensions: Uint8Array,
  relyingPartyId = "example.com"
): Uint8Array {
  const rpIdHash = createHash("sha256").update(relyingPartyId).digest()
  const flags = Buffer.from([0x01 | 0x04 | 0x80, 0, 0, 0, 0])
  return Buffer.concat([rpIdHash, flags, extensions])
}

function getWrongTOTP(totpKey: string): string {
  const valid = new Set([getTOTP(totpKey), getTOTP(totpKey, -30_000)])
  return ["000000", "111111", "222222"].find((code) => !valid.has(code))!
}

// =============================================================================
// 1. 6-digit SMS/TOTP rate limits tightened to 3 / 60 min + .reset() on success
// =============================================================================
describe("1. 6-digit SMS/TOTP rate limits (3 / 60 min + reset on success)", () => {
  test("phone sign-in code verification: 3/hr limit and resets on success", async () => {
    advanceTime(0)
    const app = await createTestApp({ emailAddress: false, phoneNumber: true })
    const signupBrowser = app.openBrowser()
    await verifySignupPhoneNumber(app, signupBrowser, phoneNumber)
    await expectOk(signupBrowser.run("set_signup_password", { password }))
    advanceTime(30 * second)

    const browser = app.openBrowser()
    await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
    const code1 = app.lastCode("sendSigninPhoneCode")

    // 2 wrong attempts, then succeed -> should reset the counter.
    expect(await browser.run("verify_phone_code_signin_phone_code", { phoneCode: "000000" })).toBe(
      "incorrect_phone_code"
    )

    expect(await browser.run("verify_phone_code_signin_phone_code", { phoneCode: "111111" })).toBe(
      "incorrect_phone_code"
    )

    await expectOk(browser.run("verify_phone_code_signin_phone_code", { phoneCode: code1 }))

    // Because success reset the limit, a new phone sign-in gets a full 3 attempts before lockout.
    advanceTime(30 * second)
    const secondBrowser = app.openBrowser()
    await expectOk(secondBrowser.run("start_phone_code_signin", { phoneNumber }))
    const code2 = app.lastCode("sendSigninPhoneCode")

    for (let i = 0; i < 3; i++) {
      expect(
        await secondBrowser.run("verify_phone_code_signin_phone_code", { phoneCode: "000000" })
      ).toBe("incorrect_phone_code")
    }

    expect(
      await secondBrowser.run("verify_phone_code_signin_phone_code", { phoneCode: code2 })
    ).toBe("rate_limited")

    advanceTime(hour - second)

    expect(
      await secondBrowser.run("verify_phone_code_signin_phone_code", { phoneCode: code2 })
    ).toBe("rate_limited")

    advanceTime(second)
    const thirdBrowser = app.openBrowser()
    await expectOk(thirdBrowser.run("start_phone_code_signin", { phoneNumber }))

    await expectOk(
      thirdBrowser.run("verify_phone_code_signin_phone_code", {
        phoneCode: app.lastCode("sendSigninPhoneCode")
      })
    )
  })

  test("SMS password reset code verification: 3/hr limit and resets on success", async () => {
    advanceTime(0)
    const app = await createTestApp({ emailAddress: false, phoneNumber: true })
    const signupBrowser = app.openBrowser()
    await verifySignupPhoneNumber(app, signupBrowser, phoneNumber)
    await expectOk(signupBrowser.run("set_signup_password", { password }))
    advanceTime(30 * second)

    const reset1 = app.openBrowser()
    await expectOk(reset1.run("start_password_reset", { phoneNumber }))
    const code1 = app.lastCode("sendPasswordResetPhoneCode")

    expect(await reset1.run("verify_password_reset_phone_code", { phoneCode: "000000" })).toBe(
      "incorrect_phone_code"
    )

    expect(await reset1.run("verify_password_reset_phone_code", { phoneCode: "111111" })).toBe(
      "incorrect_phone_code"
    )

    await expectOk(reset1.run("verify_password_reset_phone_code", { phoneCode: code1 }))

    // Success reset the limit, so a second reset gets 3 attempts before lockout.
    advanceTime(30 * second)
    const reset2 = app.openBrowser()
    await expectOk(reset2.run("start_password_reset", { phoneNumber }))
    const code2 = app.lastCode("sendPasswordResetPhoneCode")

    for (let i = 0; i < 3; i++) {
      expect(await reset2.run("verify_password_reset_phone_code", { phoneCode: "000000" })).toBe(
        "incorrect_phone_code"
      )
    }

    expect(await reset2.run("verify_password_reset_phone_code", { phoneCode: code2 })).toBe(
      "rate_limited"
    )

    advanceTime(hour - second)

    expect(await reset2.run("verify_password_reset_phone_code", { phoneCode: code2 })).toBe(
      "rate_limited"
    )

    advanceTime(second)
    const reset3 = app.openBrowser()
    await expectOk(reset3.run("start_password_reset", { phoneNumber }))

    await expectOk(
      reset3.run("verify_password_reset_phone_code", {
        phoneCode: app.lastCode("sendPasswordResetPhoneCode")
      })
    )
  })

  test("phone number verification (signup & update): 3/hr limit and resets on success", async () => {
    advanceTime(0)
    const app = await createTestApp({ phoneNumber: true })
    const browser = app.openBrowser()
    await signUp(app, browser)

    // Add phone number: 2 wrong attempts, then succeed -> resets phoneNumberVerificationRateLimit.
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    const code1 = app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")

    for (let i = 0; i < 2; i++) {
      expect(
        await browser.run("verify_phone_number_update_new_phone_number_verification_code", {
          verificationCode: "000000"
        })
      ).toBe("incorrect_verification_code")
    }

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: code1
      })
    )

    // Start updating to a new phone number: 3 wrong attempts -> 4th is rate_limited.
    advanceTime(30 * second)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))
    await expectOk(browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber }))
    const code2 = app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")

    for (let i = 0; i < 3; i++) {
      expect(
        await browser.run("verify_phone_number_update_new_phone_number_verification_code", {
          verificationCode: "000000"
        })
      ).toBe("incorrect_verification_code")
    }

    expect(
      await browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: code2
      })
    ).toBe("rate_limited")

    // Also verify signup phone verification resets on success: a cancelled signup followed by a
    // new signup for the same number gets 3 fresh attempts.
    advanceTime(30 * second)
    const signup1 = app.openBrowser()
    const freshNumber = "+14155550188"
    await expectOk(signup1.run("start_signup", { phoneNumber: freshNumber }))

    for (let i = 0; i < 2; i++) {
      expect(
        await signup1.run("verify_signup_phone_number_verification_code", {
          verificationCode: "000000"
        })
      ).toBe("incorrect_verification_code")
    }

    await expectOk(
      signup1.run("verify_signup_phone_number_verification_code", {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    )

    advanceTime(30 * second)
    const signup2 = app.openBrowser()
    await expectOk(signup2.run("start_signup", { phoneNumber: freshNumber }))

    for (let i = 0; i < 3; i++) {
      expect(
        await signup2.run("verify_signup_phone_number_verification_code", {
          verificationCode: "000000"
        })
      ).toBe("incorrect_verification_code")
    }

    expect(
      await signup2.run("verify_signup_phone_number_verification_code", {
        verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
      })
    ).toBe("rate_limited")
  })

  test("non-2FA identity verification phone code: 3/hr limit and resets on success", async () => {
    advanceTime(0)
    const app = await createTestApp({ emailAddress: false, phoneNumber: true })
    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("set_signup_password", { password }))

    await expectOk(browser.run("start_account_deletion"))
    advanceTime(30 * second)
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    const code1 = app.lastCode("sendIdentityVerificationPhoneCode")

    for (let i = 0; i < 2; i++) {
      expect(
        await browser.run("verify_identity_verification_phone_code", { phoneCode: "000000" })
      ).toBe("incorrect_phone_code")
    }

    await expectOk(browser.run("verify_identity_verification_phone_code", { phoneCode: code1 }))
    await expectOk(browser.run("cancel_account_deletion"))

    // Reset allows 3 full attempts on the next identity check before lockout.
    advanceTime(30 * second)
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    const code2 = app.lastCode("sendIdentityVerificationPhoneCode")

    for (let i = 0; i < 3; i++) {
      expect(
        await browser.run("verify_identity_verification_phone_code", { phoneCode: "000000" })
      ).toBe("incorrect_phone_code")
    }

    expect(await browser.run("verify_identity_verification_phone_code", { phoneCode: code2 })).toBe(
      "rate_limited"
    )
  })

  test("2FA registration code verification: 3/hr limit and resets on success", async () => {
    advanceTime(0)

    const app = await createTestApp({
      phoneNumber: true,
      twoFactor: { methods: ["totp", "phone_code"] }
    })

    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    // Register TOTP after 2 wrong attempts -> resets registration limit.
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const totpKey = await getTOTPKey(browser)

    for (let i = 0; i < 2; i++) {
      expect(
        await browser.run("verify_two_factor_registration_totp", { totp: getWrongTOTP(totpKey) })
      ).toBe("incorrect_totp")
    }

    await expectOk(browser.run("verify_two_factor_registration_totp", { totp: getTOTP(totpKey) }))

    // Start registering phone_code -> gets 3 full attempts before 60-minute lockout.
    advanceTime(30 * second)
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))
    await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))
    const phoneCode = app.lastCode("sendTwoFactorPhoneCode")

    for (let i = 0; i < 3; i++) {
      expect(
        await browser.run("verify_two_factor_registration_phone_code", { phoneCode: "000000" })
      ).toBe("incorrect_phone_code")
    }

    expect(await browser.run("verify_two_factor_registration_phone_code", { phoneCode })).toBe(
      "rate_limited"
    )
  })

  describe.each(["memory", "database"] as const)(
    "email vs SMS/TOTP 2FA registration rate limits (%s)",
    (rateLimit) => {
      test("keeps 8-char email (5 / 5m) independent from 6-digit SMS/TOTP (3 / 60m) and scopes resets", async () => {
        advanceTime(0)

        const app = await createTestApp({
          phoneNumber: true,
          twoFactor: { methods: ["totp", "email_code", "phone_code"] },
          rateLimit
        })

        const browser = app.openBrowser()
        await signUp(app, browser)

        await expectOk(browser.run("start_phone_number_update"))
        await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

        await expectOk(
          browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
        )

        await expectOk(
          browser.run("verify_phone_number_update_new_phone_number_verification_code", {
            verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
          })
        )

        await expectOk(browser.run("start_two_factor_registration"))
        await verifyIdentityWithEmailCode(app, browser)

        // Issue both TOTP key and email code in the same registration session.
        const totpKey = await getTOTPKey(browser)
        await expectOk(browser.run("issue_two_factor_registration_email_code"))
        const emailCode = app.lastCode("sendTwoFactorEmailCode")

        // Exhaust the 6-digit SMS/TOTP limit (3 wrong attempts -> locked out for 60m).
        for (let i = 0; i < 3; i++) {
          expect(
            await browser.run("verify_two_factor_registration_totp", {
              totp: getWrongTOTP(totpKey)
            })
          ).toBe("incorrect_totp")
        }

        expect(
          await browser.run("verify_two_factor_registration_totp", { totp: getTOTP(totpKey) })
        ).toBe("rate_limited")

        // Email 2FA registration is unaffected: 4 wrong attempts succeed as incorrect_email_code,
        // and the 5th attempt with the valid code succeeds.
        for (let i = 0; i < 4; i++) {
          expect(
            await browser.run("verify_two_factor_registration_email_code", {
              emailCode: "WRONG000"
            })
          ).toBe("incorrect_email_code")
        }

        await expectOk(browser.run("verify_two_factor_registration_email_code", { emailCode }))

        // Start a new registration session 1 second later so it doesn't expire at t = 60m.
        // Succeeding on email MUST NOT have reset the 6-digit SMS/TOTP counter.
        advanceTime(second)
        await expectOk(browser.run("start_two_factor_registration"))
        await expectOk(browser.run("verify_identity_verification_user_password", { password }))
        await expectOk(browser.run("issue_identity_verification_email_code"))

        await expectOk(
          browser.run("verify_identity_verification_email_code", {
            emailCode: app.lastCode("sendIdentityVerificationEmailCode")
          })
        )

        const secondTotpKey = await getTOTPKey(browser)

        // Still rate-limited on email at 5m - 1ms after the email success (at t = 0) and on TOTP.
        advanceTime(5 * minute - second - 1)
        await expectOk(browser.run("issue_two_factor_registration_email_code"))

        expect(
          await browser.run("verify_two_factor_registration_email_code", {
            emailCode: app.lastCode("sendTwoFactorEmailCode")
          })
        ).toBe("rate_limited")

        expect(
          await browser.run("verify_two_factor_registration_totp", {
            totp: getTOTP(secondTotpKey)
          })
        ).toBe("rate_limited")

        // At exactly 5 minutes, email registration resets while TOTP stays blocked.
        advanceTime(1)

        expect(
          await browser.run("verify_two_factor_registration_email_code", {
            emailCode: "WRONG000"
          })
        ).toBe("incorrect_email_code")

        expect(
          await browser.run("verify_two_factor_registration_totp", {
            totp: getTOTP(secondTotpKey)
          })
        ).toBe("rate_limited")

        // Advance to 59 minutes so email resets again, then exhaust all 5 attempts right before
        // TOTP unlocks at 60 minutes.
        advanceTime(54 * minute)

        for (let i = 0; i < 5; i++) {
          expect(
            await browser.run("verify_two_factor_registration_email_code", {
              emailCode: "WRONG000"
            })
          ).toBe("incorrect_email_code")
        }

        expect(
          await browser.run("verify_two_factor_registration_email_code", {
            emailCode: app.lastCode("sendTwoFactorEmailCode")
          })
        ).toBe("rate_limited")

        // Advance to 60 minutes - 1ms from the last allowed TOTP attempt: TOTP still locked out.
        advanceTime(minute - 1)

        expect(
          await browser.run("verify_two_factor_registration_totp", {
            totp: getTOTP(secondTotpKey)
          })
        ).toBe("rate_limited")

        // At 60 minutes, TOTP unlocks even though email is exhausted, and TOTP success does NOT
        // reset the locked-out email counter.
        advanceTime(1)

        await expectOk(
          browser.run("verify_two_factor_registration_totp", {
            totp: getTOTP(secondTotpKey)
          })
        )

        // Start one more registration session and confirm email is still rate-limited (only 1m elapsed).
        advanceTime(30 * second)
        await expectOk(browser.run("start_two_factor_registration"))
        await expectOk(browser.run("verify_identity_verification_user_password", { password }))

        await expectOk(
          browser.run("verify_identity_verification_totp", { totp: getTOTP(secondTotpKey) })
        )

        await expectOk(browser.run("issue_two_factor_registration_email_code"))

        expect(
          await browser.run("verify_two_factor_registration_email_code", {
            emailCode: app.lastCode("sendTwoFactorEmailCode")
          })
        ).toBe("rate_limited")
      })
    }
  )

  test("custom rateLimit receives distinct keys for email vs SMS/TOTP 2FA registration", async () => {
    advanceTime(0)
    const keys: string[] = []

    const app = await createTestApp({
      phoneNumber: true,
      twoFactor: { methods: ["totp", "email_code", "phone_code"] },
      rateLimit: (key) => {
        keys.push(key)
        return true
      }
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)

    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const totpKey = await getTOTPKey(browser)
    await expectOk(browser.run("issue_two_factor_registration_email_code"))
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))

    keys.length = 0
    await browser.run("verify_two_factor_registration_totp", { totp: getWrongTOTP(totpKey) })
    await browser.run("verify_two_factor_registration_phone_code", { phoneCode: "000000" })
    await browser.run("verify_two_factor_registration_email_code", { emailCode: "WRONG000" })

    expect(keys).toEqual([
      `userTwoFactorRegistrationCodeVerificationRateLimit:${userId}`,
      `userTwoFactorRegistrationCodeVerificationRateLimit:${userId}`,
      `userTwoFactorRegistrationEmailCodeVerificationRateLimit:${userId}`
    ])
  })

  test("failed rate-limit reset preserves committed phone-code sign-in and 2FA enrollment results", async () => {
    advanceTime(0)

    const app = await createTestApp({
      phoneNumber: true,
      twoFactor: { methods: ["totp"] },
      rateLimit: "database"
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_phone_number_update_user_password", { password }))

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: phoneNumber })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    // 1) Simulate rate_limit reset failure during 2FA TOTP enrollment: recovery codes must still be returned.
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const totpKey = await getTOTPKey(browser)

    const resetSpy = vi
      .spyOn(DatabaseLimit.prototype, "reset")
      .mockRejectedValueOnce(new Error("simulated rate_limit reset failure"))

    try {
      const enrollResult = await browser.sendAction("verify_two_factor_registration_totp", {
        totp: getTOTP(totpKey)
      })

      expect(enrollResult.ok).toBe(true)

      if (!enrollResult.ok) {
        throw new Error(`expected ok, got ${enrollResult.errorCode}`)
      }

      expect(enrollResult.values.recoveryCodes).toHaveLength(10)

      expect(
        app.logs.some(
          (entry) =>
            entry.type === "action_internal_error" &&
            entry.action === "verify_two_factor_registration_totp" &&
            String(entry.message ?? "").includes("failed to reset rate limit")
        )
      ).toBe(true)

      // 2) Simulate rate_limit reset failure during phone-code sign-in: session cookie must still be issued.
      const signinBrowser = app.openBrowser()
      advanceTime(30 * second)
      await expectOk(signinBrowser.run("start_phone_code_signin", { phoneNumber }))
      const code = app.lastCode("sendSigninPhoneCode")

      resetSpy.mockRejectedValueOnce(new Error("simulated phone signin reset failure"))
      await expectOk(signinBrowser.run("verify_phone_code_signin_phone_code", { phoneCode: code }))

      const { session } = await app.auth.validateRequestSessionToken(signinBrowser.openPage())

      expect(session.userId).toBe(userId)

      expect(
        app.logs.some(
          (entry) =>
            entry.type === "action_internal_error" &&
            entry.action === "verify_phone_code_signin_phone_code" &&
            String(entry.message ?? "").includes("failed to reset rate limit")
        )
      ).toBe(true)
    } finally {
      resetSpy.mockRestore()
    }
  })
})

// =============================================================================
// 2. Password reset retains existing sessions unless sign_out_all_devices is chosen
// =============================================================================
describe("2. Password reset session retention and optional sign-out-all choice", () => {
  describe.each<{ name: string; createDatabase: CreateTestDatabase }>([
    { name: "SQLite", createDatabase: createSQLiteDatabase },
    { name: "SQLite without foreign keys", createDatabase: createSQLiteDatabaseWithoutForeignKeys },
    { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
  ])("on $name", ({ createDatabase }) => {
    test("keeps existing sessions when declining sign-out-all and signs out all devices when explicitly chosen", async () => {
      const app = await createTestApp({ createDatabase, rateLimit: false })
      openDatabases.push(app.database)
      const device1 = app.openBrowser()
      const userId = await signUp(app, device1)

      const device2 = app.openBrowser()
      await expectOk(device2.run("sign_in", { emailAddress, password }))

      expect(await app.auth.getUserSessions(userId)).toHaveLength(2)

      const resetBrowser = app.openBrowser()
      await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

      await expectOk(
        resetBrowser.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
      )

      await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword }))

      // Declining sign-out-all preserves existing sessions alongside the fresh reset session.
      const sessions = await app.auth.getUserSessions(userId)
      expect(sessions).toHaveLength(3)

      for (const browser of [device1, device2, resetBrowser]) {
        const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
        expect(session.userId).toBe(userId)
      }

      // Choosing to sign out of all devices revokes every session, including prior devices and the fresh reset session.
      await expectOk(resetBrowser.run("sign_out_all_devices"))
      expect(await app.auth.getUserSessions(userId)).toHaveLength(0)

      for (const browser of [device1, device2, resetBrowser]) {
        await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
          InvalidSessionTokenError
        )

        expect(await browser.run("sign_out")).toBe("invalid_session_token")
      }
    })
  })

  test("ordinary signed-in password change preserves other sessions unless sign_out_all_devices is called", async () => {
    const app = await createTestApp({ rateLimit: false })
    const device1 = app.openBrowser()
    const userId = await signUp(app, device1)

    const device2 = app.openBrowser()
    await expectOk(device2.run("sign_in", { emailAddress, password }))

    await expectOk(device1.run("start_password_update"))
    await expectOk(device1.run("verify_password_update_user_password", { password }))
    await expectOk(device1.run("set_password_update_new_password", { newPassword }))

    expect(await app.auth.getUserSessions(userId)).toHaveLength(2)
    expect(await device2.run("sign_out")).toBe("ok")
  })
})

// =============================================================================
// 3. WebAuthn registration clientDataJSON + challenge + credentialIdLength >= 1
// =============================================================================
describe("3. WebAuthn registration clientDataJSON, challenge binding, and non-empty credentialId", () => {
  const badClientDataCases: [
    string,
    (validChallenge: Uint8Array) => {
      webauthnAuthenticatorData: string
      webauthnClientDataJSON: string
    }
  ][] = [
    [
      "empty clientDataJSON",
      (challenge) => ({
        ...createPasskey().createCredential(challenge),
        webauthnClientDataJSON: ""
      })
    ],
    [
      "non-JSON clientDataJSON",
      (challenge) => ({
        ...createPasskey().createCredential(challenge),
        webauthnClientDataJSON: Buffer.from("not json").toString("base64")
      })
    ],
    [
      "JSON array clientDataJSON",
      (challenge) => ({
        ...createPasskey().createCredential(challenge),
        webauthnClientDataJSON: Buffer.from("[]").toString("base64")
      })
    ],
    [
      "wrong type (webauthn.get)",
      (challenge) =>
        createPasskey().createCredential(challenge, { clientData: { type: "webauthn.get" } })
    ],
    [
      "wrong origin",
      (challenge) =>
        createPasskey().createCredential(challenge, {
          clientData: { origin: "https://evil.example" }
        })
    ],
    ["wrong challenge", () => createPasskey().createCredential(new Uint8Array(32))],
    [
      "crossOrigin: true",
      (challenge) =>
        createPasskey().createCredential(challenge, { clientData: { crossOrigin: true } })
    ]
  ]

  test("signup passkey registration validates clientDataJSON and rejects 0-byte credentialId", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)

    const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())
    const challenge = signupSession.passkeyRegistrationChallenge!
    expect(challenge).toBeInstanceOf(Uint8Array)
    // 32 random bytes, and the six algorithms that it offers.
    expect(challenge).toHaveLength(44)

    for (const [, build] of badClientDataCases) {
      expect(await browser.run("set_signup_passkey_webauthn_credential", build(challenge))).toBe(
        "invalid_webauthn_client_data_json"
      )
    }

    const valid = createPasskey().createCredential(challenge)

    expect(
      await browser.run("set_signup_passkey_webauthn_credential", {
        webauthnAuthenticatorData: buildAuthenticatorDataWithZeroCredentialId(),
        webauthnClientDataJSON: valid.webauthnClientDataJSON
      })
    ).toBe("invalid_webauthn_authenticator_data")

    await expectOk(browser.run("set_signup_passkey_webauthn_credential", valid))
    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
  })

  test("passkey registration validates clientDataJSON and rejects 0-byte credentialId", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    const { passkeyRegistrationSession } =
      await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

    const challenge = passkeyRegistrationSession.passkeyRegistrationChallenge!
    expect(challenge).toBeInstanceOf(Uint8Array)
    // 32 random bytes, and the six algorithms that it offers.
    expect(challenge).toHaveLength(44)

    for (const [, build] of badClientDataCases) {
      expect(
        await browser.run("set_passkey_registration_passkey_webauthn_credential", build(challenge))
      ).toBe("invalid_webauthn_client_data_json")
    }

    const valid = createPasskey().createCredential(challenge)

    expect(
      await browser.run("set_passkey_registration_passkey_webauthn_credential", {
        webauthnAuthenticatorData: buildAuthenticatorDataWithZeroCredentialId(),
        webauthnClientDataJSON: valid.webauthnClientDataJSON
      })
    ).toBe("invalid_webauthn_authenticator_data")

    await expectOk(browser.run("set_passkey_registration_passkey_webauthn_credential", valid))
    await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" }))
  })

  test("account recovery validates clientDataJSON, rejects 0-byte credentialId, and rotates challenge on credential replacement", async () => {
    const app = await createTestApp({ allowPasskeyOnly: true, rateLimit: false })
    const browser = app.openBrowser()
    const originalPasskey = createPasskey()
    await signUp(app, browser, { passkey: originalPasskey })
    const [recoveryCode] = await generateRecoveryCodes(app, browser, originalPasskey)
    await updatePasskeyOnly(app, browser, originalPasskey, true)

    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCode! }))

    const readSession = async () =>
      (await app.auth.validateRequestAccountRecoverySessionToken(visitor.openPage()))
        .accountRecoverySession

    const session1 = await readSession()
    const challenge1 = session1.passkeyRegistrationChallenge!
    expect(challenge1).toEqual(session1.passkeyVerificationChallenge)

    for (const [, build] of badClientDataCases) {
      expect(
        await visitor.run("set_account_recovery_passkey_webauthn_credential", build(challenge1))
      ).toBe("invalid_webauthn_client_data_json")
    }

    const firstKey = createPasskey()
    const firstCredential = firstKey.createCredential(challenge1)

    expect(
      await visitor.run("set_account_recovery_passkey_webauthn_credential", {
        webauthnAuthenticatorData: buildAuthenticatorDataWithZeroCredentialId(),
        webauthnClientDataJSON: firstCredential.webauthnClientDataJSON
      })
    ).toBe("invalid_webauthn_authenticator_data")

    // Save first credential -> challenge must rotate.
    await expectOk(visitor.run("set_account_recovery_passkey_webauthn_credential", firstCredential))

    const session2 = await readSession()
    const challenge2 = session2.passkeyRegistrationChallenge!
    expect(challenge2).toEqual(session2.passkeyVerificationChallenge)
    expect(Buffer.from(challenge2)).not.toEqual(Buffer.from(challenge1))

    // Stale challenge1 cannot be reused to replace the credential.
    const replacementKey = createPasskey()

    expect(
      await visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        replacementKey.createCredential(challenge1)
      )
    ).toBe("invalid_webauthn_client_data_json")

    // Replacing with rotated challenge2 succeeds and rotates again to challenge3.
    await expectOk(
      visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        replacementKey.createCredential(challenge2, {
          userHandle: session2.webauthnUserHandle
        })
      )
    )

    const session3 = await readSession()
    const challenge3 = session3.passkeyVerificationChallenge
    expect(Buffer.from(challenge3)).not.toEqual(Buffer.from(challenge2))

    // Verifying with stale challenge2 fails; verifying with challenge3 succeeds.
    const { webauthnCredentialId: _1, ...staleSig } = replacementKey.sign(challenge2)

    expect(await visitor.run("verify_account_recovery_passkey_webauthn_signature", staleSig)).toBe(
      "invalid_webauthn_client_data_json"
    )

    const { webauthnCredentialId: _2, ...validSig } = replacementKey.sign(challenge3)
    await expectOk(visitor.run("verify_account_recovery_passkey_webauthn_signature", validSig))

    const verifiedSession = await readSession()
    expect(verifiedSession.passkeyVerified).toBe(true)
    expect(verifiedSession.passkeyRegistrationChallenge).toBeNull()

    await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "Recovered" }))
  })

  test("concurrent overlapping account recovery passkey saves reject the stale write with conflict", async () => {
    const app = await createTestApp({
      allowPasskeyOnly: true,
      createDatabase: createSQLiteDatabase,
      rateLimit: false
    })

    openDatabases.push(app.database)
    const browser = app.openBrowser()
    const originalPasskey = createPasskey()
    await signUp(app, browser, { passkey: originalPasskey })
    const [recoveryCode] = await generateRecoveryCodes(app, browser, originalPasskey)
    await updatePasskeyOnly(app, browser, originalPasskey, true)

    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCode! }))

    const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
      visitor.openPage()
    )

    const challenge = accountRecoverySession.passkeyRegistrationChallenge!
    const losingKey = createPasskey()
    const winningKey = createPasskey()
    const losingCredential = losingKey.createCredential(challenge)

    const winningCredential = winningKey.createCredential(challenge, {
      userHandle: accountRecoverySession.webauthnUserHandle
    })

    // Interleave a second overlapping save using the same challenge right before the first save updates.
    const db = app.database.database as DatabaseAdapter
    const originalCount = db.count.bind(db)
    let interleaved = false
    let winningResult: string | null = null

    const countSpy = vi.spyOn(db, "count").mockImplementation(async (table, input) => {
      const result = await originalCount(table as never, input as never)

      if (!interleaved && table === "passkey") {
        interleaved = true

        winningResult = await visitor.run(
          "set_account_recovery_passkey_webauthn_credential",
          winningCredential
        )
      }

      return result
    })

    let losingResult: string

    try {
      losingResult = await visitor.run(
        "set_account_recovery_passkey_webauthn_credential",
        losingCredential
      )
    } finally {
      countSpy.mockRestore()
    }

    expect(interleaved).toBe(true)
    expect(winningResult).toBe("ok")
    expect(losingResult).toBe("conflict")

    // The stored credential must belong to winningKey, verified with the rotated challenge.
    const { accountRecoverySession: afterRace } =
      await app.auth.validateRequestAccountRecoverySessionToken(visitor.openPage())

    const { webauthnCredentialId: _ignored, ...winningSig } = winningKey.sign(
      afterRace.passkeyVerificationChallenge
    )

    await expectOk(visitor.run("verify_account_recovery_passkey_webauthn_signature", winningSig))
  })
})

// =============================================================================
// 4. DB-backed per-IP rate limits (20 / 5 min) on start_passkey_signin & start_oauth_signin
// =============================================================================
describe("4. Per-IP rate limits (20 / 5 min) on start_passkey_signin and start_oauth_signin", () => {
  test.each(["database", "memory"] as const)(
    "rate-limits start_passkey_signin after 20 requests per IP (%s)",
    async (rateLimit) => {
      advanceTime(0)
      const app = await createTestApp({ rateLimit })
      const browserA = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.10" } })
      const browserAMapped = app.openBrowser({ headers: { "X-Real-IP": "::ffff:203.0.113.10" } })
      const browserB = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.11" } })

      for (let i = 0; i < 20; i++) {
        await expectOk(browserA.run("start_passkey_signin"))
      }

      expect(await browserA.run("start_passkey_signin")).toBe("rate_limited")
      expect(await browserAMapped.run("start_passkey_signin")).toBe("rate_limited")
      await expectOk(browserB.run("start_passkey_signin"))

      advanceTime(5 * minute - second)
      expect(await browserA.run("start_passkey_signin")).toBe("rate_limited")

      advanceTime(second)
      await expectOk(browserA.run("start_passkey_signin"))
    }
  )

  test.each(["database", "memory"] as const)(
    "rate-limits start_oauth_signin after 20 requests per IP (%s)",
    async (rateLimit) => {
      advanceTime(0)
      const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit })
      const browserA = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.20" } })
      const browserAMapped = app.openBrowser({ headers: { "X-Real-IP": "::ffff:203.0.113.20" } })
      const browserB = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.21" } })

      for (let i = 0; i < 20; i++) {
        await expectOk(browserA.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))
      }

      expect(await browserA.run("start_oauth_signin", { provider: "acme", ...oauthURLs })).toBe(
        "rate_limited"
      )

      expect(
        await browserAMapped.run("start_oauth_signin", { provider: "acme", ...oauthURLs })
      ).toBe("rate_limited")

      await expectOk(browserB.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))

      advanceTime(5 * minute - second)

      expect(await browserA.run("start_oauth_signin", { provider: "acme", ...oauthURLs })).toBe(
        "rate_limited"
      )

      advanceTime(second)
      await expectOk(browserA.run("start_oauth_signin", { provider: "acme", ...oauthURLs }))
    }
  )
})

// =============================================================================
// 5. IPv4-mapped IPv6 canonicalization, static origin, getClientIPAddress cap
// =============================================================================
describe("5. IPv4-mapped IPv6 canonicalization, static origin, and getClientIPAddress", () => {
  test("canonicalizes IPv4-mapped IPv6 addresses to IPv4 and shares rate-limit buckets", async () => {
    expect(getClientIPAddressRateLimitKey("::ffff:203.0.113.1")).toBe("203.0.113.1")
    expect(getClientIPAddressRateLimitKey("::FFFF:203.0.113.1")).toBe("203.0.113.1")
    expect(getClientIPAddressRateLimitKey("0:0:0:0:0:ffff:cb00:7101")).toBe("203.0.113.1")

    expect(getClientIPAddressRateLimitKey("0000:0000:0000:0000:0000:ffff:203.0.113.1")).toBe(
      "203.0.113.1"
    )

    advanceTime(0)
    const app = await createTestApp()

    const send = (ip: string) =>
      app.auth.handleRequest({
        request: new Request("https://example.com/api/auth/action", {
          method: "OPTIONS",
          headers: { "X-Real-IP": ip }
        })
      })

    for (let i = 0; i < 100; i++) {
      expect((await send("203.0.113.42")).status).toBe(204)
    }

    expect((await send("::ffff:203.0.113.42")).status).toBe(429)
    expect((await send("0:0:0:0:0:ffff:cb00:712a")).status).toBe(429)
  })

  test("static origin overrides Host and X-Forwarded-Proto for OAuth callbacks, WebAuthn, and Secure cookies", async () => {
    const configuredOrigin = "https://auth.example.org"

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      origin: configuredOrigin,
      rateLimit: false
    })

    // Simulate a reverse proxy forwarding requests as plain http://internal.local.
    const browser = app.openBrowser({
      baseURL: "http://internal.local",
      headers: { "X-Forwarded-Proto": "http" }
    })

    // OAuth redirect_uri uses the static configured origin.
    const authorizationURL = await startOAuthSignin(browser)

    expect(new URL(authorizationURL).searchParams.get("redirect_uri")).toBe(
      `${configuredOrigin}/api/auth/callback/acme`
    )

    // Cookies include Secure because configured origin is https:// even on http:// request.
    expect(browser.setCookies.some((cookie) => cookie.includes("Secure"))).toBe(true)

    // WebAuthn registration enforces the static origin and RP ID (auth.example.org), rejecting internal.local.
    await verifySignupEmailAddress(app, browser, emailAddress)

    const wrongOriginPasskey = createPasskey({ origin: "http://internal.local" })

    expect(
      await browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser, wrongOriginPasskey)
      )
    ).toBe("invalid_webauthn_authenticator_data")

    const rightOriginPasskey = createPasskey({ origin: configuredOrigin })

    await expectOk(
      browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser, rightOriginPasskey)
      )
    )

    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Prod key" }))

    // A configured http:// origin ignores a spoofed X-Forwarded-Proto: https header for Secure cookies.
    const httpApp = await createTestApp({
      methods: allMethodsWithOAuth,
      origin: "http://localhost:3000",
      rateLimit: false
    })

    const httpBrowser = httpApp.openBrowser({
      baseURL: "http://localhost:3000",
      headers: { "X-Forwarded-Proto": "https" }
    })

    await startOAuthSignin(httpBrowser)
    expect(httpBrowser.setCookies.length).toBeGreaterThan(0)
    expect(httpBrowser.setCookies.some((cookie) => cookie.includes("Secure"))).toBe(false)
  })

  test("getClientIPAddress trims whitespace and caps length at 100 characters", () => {
    const send = async () => {}

    const shared = createSharedServer({
      database: new DocumentDatabase(),
      emailAddress: {
        sendCode: send
      },
      signinCode: { emailAddress: true }
    })

    const paddedRequest = new Request("https://example.com", {
      headers: { "X-Real-IP": "   203.0.113.5   " }
    })

    expect(getClientIPAddress(shared, paddedRequest)).toBe("203.0.113.5")

    const longHeader = `  ${"x".repeat(150)}  `

    const longRequest = new Request("https://example.com", {
      headers: { "X-Real-IP": longHeader }
    })

    expect(getClientIPAddress(shared, longRequest)).toBe("x".repeat(100))
    expect(getClientIPAddress(shared, longRequest)).toHaveLength(100)
  })
})

// =============================================================================
// 6. completeIdentityVerification enforces matched codeHash exists
// =============================================================================
describe("6. Identity verification rejects revoked or replaced codes concurrently", () => {
  test("email code verification returns conflict if code is revoked mid-flight", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const issuedCode = app.lastCode("sendIdentityVerificationEmailCode")

    const originalAcquire = Semaphore.prototype.acquire
    let revoked = false

    const spy = vi.spyOn(Semaphore.prototype, "acquire").mockImplementation(async function (
      this: Semaphore
    ) {
      await originalAcquire.call(this)

      if (!revoked) {
        revoked = true
        await expectOk(browser.run("revoke_identity_verification_email_code"))
      }
    })

    try {
      expect(
        await browser.run("verify_identity_verification_email_code", { emailCode: issuedCode })
      ).toBe("conflict")
    } finally {
      spy.mockRestore()
    }

    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
  })

  test("email code verification returns conflict if code is replaced mid-flight", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_email_code"))
    const firstCode = app.lastCode("sendIdentityVerificationEmailCode")

    const originalAcquire = Semaphore.prototype.acquire
    let reissued = false

    const spy = vi.spyOn(Semaphore.prototype, "acquire").mockImplementation(async function (
      this: Semaphore
    ) {
      await originalAcquire.call(this)

      if (!reissued) {
        reissued = true
        // Release while reissuing so the nested issue call doesn't deadlock if concurrency=1.
        this.release()
        await expectOk(browser.run("issue_identity_verification_email_code"))
        await originalAcquire.call(this)
      }
    })

    try {
      expect(
        await browser.run("verify_identity_verification_email_code", { emailCode: firstCode })
      ).toBe("conflict")
    } finally {
      spy.mockRestore()
    }

    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")

    // The newly issued code still succeeds.
    const secondCode = app.lastCode("sendIdentityVerificationEmailCode")
    expect(secondCode).not.toBe(firstCode)

    await expectOk(
      browser.run("verify_identity_verification_email_code", { emailCode: secondCode })
    )

    await expectOk(browser.run("confirm_account_deletion"))
  })

  test("phone code verification returns conflict if code is revoked or replaced mid-flight", async () => {
    const app = await createTestApp({ emailAddress: false, phoneNumber: true, rateLimit: false })
    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("set_signup_password", { password }))
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    const firstCode = app.lastCode("sendIdentityVerificationPhoneCode")

    const originalAcquire = Semaphore.prototype.acquire
    let revoked = false

    const revokeSpy = vi.spyOn(Semaphore.prototype, "acquire").mockImplementation(async function (
      this: Semaphore
    ) {
      await originalAcquire.call(this)

      if (!revoked) {
        revoked = true
        await expectOk(browser.run("revoke_identity_verification_phone_code"))
      }
    })

    try {
      expect(
        await browser.run("verify_identity_verification_phone_code", { phoneCode: firstCode })
      ).toBe("conflict")
    } finally {
      revokeSpy.mockRestore()
    }

    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")

    // Reissue mid-flight test.
    await expectOk(browser.run("issue_identity_verification_phone_code"))
    const codeA = app.lastCode("sendIdentityVerificationPhoneCode")

    let reissued = false

    const reissueSpy = vi.spyOn(Semaphore.prototype, "acquire").mockImplementation(async function (
      this: Semaphore
    ) {
      await originalAcquire.call(this)

      if (!reissued) {
        reissued = true
        this.release()
        await expectOk(browser.run("issue_identity_verification_phone_code"))
        await originalAcquire.call(this)
      }
    })

    try {
      expect(
        await browser.run("verify_identity_verification_phone_code", { phoneCode: codeA })
      ).toBe("conflict")
    } finally {
      reissueSpy.mockRestore()
    }

    expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")

    const codeB = app.lastCode("sendIdentityVerificationPhoneCode")
    await expectOk(browser.run("verify_identity_verification_phone_code", { phoneCode: codeB }))
    await expectOk(browser.run("confirm_account_deletion"))
  })
})

// =============================================================================
// 7. OAuth token encryption AAD, key rotation, startup check
// =============================================================================
describe("7. OAuth token encryption AAD, rotation, and key length validation", () => {
  const key1 = "oauth-token-encryption-key-number-1-32+"
  const key2 = "oauth-token-encryption-key-number-2-32+"

  test("binds AAD so ciphertext cannot be decrypted under a different provider, providerUserId or token type", async () => {
    const provider = createProviderServer().config

    const { accessToken, refreshToken } = await encryptOAuthTokens(
      "acme",
      provider,
      {
        accessToken: "secret-access-token",
        refreshToken: "secret-refresh-token",
        accessTokenExpiresAt: null
      },
      "user-1"
    )

    expect(await decryptToken(provider, accessToken, "user-1", "access")).toBe(
      "secret-access-token"
    )

    expect(await decryptToken(provider, refreshToken!, "user-1", "refresh")).toBe(
      "secret-refresh-token"
    )

    await expect(decryptToken(provider, accessToken, "user-1", "refresh")).rejects.toThrow()
    await expect(decryptToken(provider, refreshToken!, "user-1", "access")).rejects.toThrow()

    for (const [token, tokenType] of [
      [accessToken, "access"],
      [refreshToken!, "refresh"]
    ] as const) {
      await expect(decryptToken(provider, token, "user-2", tokenType)).rejects.toThrow()
      await expect(decryptToken(provider, token, "user-1", tokenType, "other")).rejects.toThrow()
    }
  })

  test("only accepts the exact AAD of an account's token", async () => {
    const provider = createProviderServer().config
    const encoder = new TextEncoder()

    const secret = await crypto.subtle.importKey(
      "raw",
      encoder.encode(provider.clientSecret),
      "HKDF",
      false,
      ["deriveKey"]
    )

    const key = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: new Uint8Array(0),
        info: encoder.encode("auth-ts oauth token encryption")
      },
      secret,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"]
    )

    const encrypt = async (additionalData: string) => {
      const iv = crypto.getRandomValues(new Uint8Array(12))

      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(additionalData) },
        key,
        encoder.encode("access-token")
      )

      return Buffer.concat([iv, new Uint8Array(ciphertext)]).toString("base64")
    }

    const token = await encrypt('["acme","user-1","access"]')
    expect(await decryptToken(provider, token, "user-1")).toBe("access-token")

    // For AES-GCM, empty AAD is the same as none.
    for (const additionalData of ["", "user-1", '["acme","user-1"]']) {
      const unbound = await encrypt(additionalData)
      await expect(decryptToken(provider, unbound, "user-1")).rejects.toThrow()
    }
  })

  test("end-to-end: swapping stored encrypted OAuth tokens between accounts fails decryption", async () => {
    const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit: false })
    const browser1 = app.openBrowser()
    const browser2 = app.openBrowser()

    expect(
      await signInWithOAuth(app, browser1, { id: "user-1", emailAddress: "one@example.com" })
    ).toBe("ok")

    expect(
      await signInWithOAuth(app, browser2, { id: "user-2", emailAddress: "two@example.com" })
    ).toBe("ok")

    const [account1] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser1))
    const [account2] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser2))

    // Copy user-1's encrypted access token onto user-2's row.
    await app.database.query(
      `UPDATE oauth_account SET access_token = (SELECT access_token FROM oauth_account WHERE id = '${account1!.id}') WHERE id = '${account2!.id}'`
    )

    await expect(app.auth.getOAuthAccessToken(account2!.id)).rejects.toThrow(
      InvalidOAuthAccessTokenError
    )
  })

  test.each([
    ["access_token", "the refresh token of the same account", "refresh_token", "user-1"],
    ["access_token", "the refresh token of another account", "refresh_token", "user-2"],
    ["refresh_token", "the access token of the same account", "access_token", "user-1"],
    ["refresh_token", "the access token of another account", "access_token", "user-2"],
    ["refresh_token", "the refresh token of another account", "refresh_token", "user-2"]
  ])("end-to-end: %s can't hold %s", async (target, _, source, sourceUserId) => {
    const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit: false })

    for (const id of ["user-1", "user-2"]) {
      app.provider.tokenResponse = { refresh_token: `refresh-token-${id}`, expires_in: 3600 }
      const user = { id, emailAddress: `${id}@example.com` }
      expect(await signInWithOAuth(app, app.openBrowser(), user)).toBe("ok")
    }

    const [account] = await app.database.query(
      "SELECT id FROM oauth_account WHERE provider_user_id = 'user-1'"
    )

    const accountId = String(account!.id)
    expect(await app.auth.getOAuthAccessToken(accountId)).toBe("access-token-1")

    // An access token that never expires is used as it is. One that expired needs the refresh token.
    const expiresAt = target === "access_token" ? "NULL" : app.database.toSQLDate(Date.now())

    await app.database.query(
      `UPDATE oauth_account SET access_token_expires_at = ${expiresAt}, ${target} = (SELECT ${source} FROM oauth_account WHERE provider_user_id = '${sourceUserId}') WHERE id = '${accountId}'`
    )

    const fetchSpy = vi.spyOn(app.provider, "fetch")

    await expect(app.auth.getOAuthAccessToken(accountId)).rejects.toThrow(
      InvalidOAuthAccessTokenError
    )

    await expect(app.auth.getOAuthUser(accountId)).rejects.toThrow(InvalidOAuthAccessTokenError)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test("end-to-end: a repeat sign-in doesn't accept an access token as the retained refresh token", async () => {
    const app = await createTestApp({ methods: allMethodsWithOAuth, rateLimit: false })
    app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))
    await app.database.query("UPDATE oauth_account SET refresh_token = access_token")

    app.provider.tokenResponse = { expires_in: 3600 }
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-2")
    advanceTime(hour)
    const fetchSpy = vi.spyOn(app.provider, "fetch")

    await expect(app.auth.getOAuthAccessToken(account!.id)).rejects.toThrow(
      InvalidOAuthAccessTokenError
    )

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  test("end-to-end: a colon in a provider's name doesn't make two accounts the same", async () => {
    const { config } = createProviderServer()

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      oauth: { acme: config, "acme:eu": config },
      rateLimit: false
    })

    // Joined with a colon, both are acme:eu:1.
    const accounts = [
      { provider: "acme", id: "eu:1", emailAddress: "one@example.com" },
      { provider: "acme:eu", id: "1", emailAddress: "two@example.com" }
    ]

    for (const { provider, ...user } of accounts) {
      const browser = app.openBrowser()
      const callbackURL = app.provider.authorize(await startOAuthSignin(browser, provider), user)
      expect(await openCallback(browser, callbackURL)).toBe("ok")
    }

    const [account] = await app.database.query(
      "SELECT id FROM oauth_account WHERE provider = 'acme'"
    )

    const accountId = String(account!.id)
    expect(await app.auth.getOAuthAccessToken(accountId)).toBe("access-token-1")

    await app.database.query(
      `UPDATE oauth_account SET access_token = (SELECT access_token FROM oauth_account WHERE provider = 'acme:eu') WHERE id = '${accountId}'`
    )

    await expect(app.auth.getOAuthAccessToken(accountId)).rejects.toThrow(
      InvalidOAuthAccessTokenError
    )
  })

  test("supports tokenEncryptionKey rotation + clientSecret fallback", async () => {
    const baseProvider = createProviderServer().config

    const encryptedWithClientSecret = await encryptOAuthTokens(
      "acme",
      baseProvider,
      { accessToken: "client-secret-token", refreshToken: null, accessTokenExpiresAt: null },
      "user-1"
    )

    // Decrypting with a newly configured tokenEncryptionKey falls back to clientSecret.
    const withKey1: OAuthProvider = { ...baseProvider, tokenEncryptionKey: key1 }

    expect(await decryptToken(withKey1, encryptedWithClientSecret.accessToken, "user-1")).toBe(
      "client-secret-token"
    )

    // Encrypt with key1, then rotate to [key2, key1]: decrypts old key1 token and encrypts new ones with key2.
    const encryptedWithKey1 = await encryptOAuthTokens(
      "acme",
      withKey1,
      { accessToken: "key1-token", refreshToken: null, accessTokenExpiresAt: null },
      "user-1"
    )

    const rotated: OAuthProvider = { ...baseProvider, tokenEncryptionKey: [key2, key1] }

    expect(await decryptToken(rotated, encryptedWithKey1.accessToken, "user-1")).toBe("key1-token")

    const encryptedWithKey2 = await encryptOAuthTokens(
      "acme",
      rotated,
      { accessToken: "key2-token", refreshToken: null, accessTokenExpiresAt: null },
      "user-1"
    )

    expect(await decryptToken(rotated, encryptedWithKey2.accessToken, "user-1")).toBe("key2-token")

    // Old config (only key1 + clientSecret) cannot decrypt tokens encrypted with key2.
    await expect(decryptToken(withKey1, encryptedWithKey2.accessToken, "user-1")).rejects.toThrow()
  })

  test.each(["", "short", "a".repeat(31)])(
    "throws at startup when tokenEncryptionKey string is shorter than 32 chars (%j)",
    (shortKey) => {
      const provider: OAuthProvider = {
        ...createProviderServer().config,
        tokenEncryptionKey: shortKey
      }

      expect(() =>
        createAuth({
          database: new DocumentDatabase(),
          oauth: { acme: provider }
        })
      ).toThrow("oauth.acme.tokenEncryptionKey must have at least 32 characters")
    }
  )

  test.each([[[key1, "short"]], [["a".repeat(31), key1]]])(
    "throws at startup when tokenEncryptionKey array contains a key shorter than 32 chars (%j)",
    (keys) => {
      const provider: OAuthProvider = {
        ...createProviderServer().config,
        tokenEncryptionKey: keys
      }

      expect(() =>
        createAuth({
          database: new DocumentDatabase(),
          oauth: { acme: provider }
        })
      ).toThrow("oauth.acme.tokenEncryptionKey must have at least 32 characters")
    }
  )

  test("re-encrypts retained refresh token under primary key when refresh omits replacement refresh token", async () => {
    advanceTime(0)

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      createDatabase: createSQLiteDatabase,
      rateLimit: false
    })

    openDatabases.push(app.database)

    // Encrypt initial sign-in tokens under key1 (and return both access_token and refresh_token).
    app.provider.config.tokenEncryptionKey = key1
    app.provider.tokenResponse = { refresh_token: "persistent-refresh-token", expires_in: 60 }

    const browser = app.openBrowser()

    expect(
      await signInWithOAuth(app, browser, { id: "rot-user-1", emailAddress: "rot@example.com" })
    ).toBe("ok")

    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))

    // Provider omits refresh_token on refresh (RFC 6749 §6).
    app.provider.tokenResponse = { expires_in: 60 }

    // Rotate to [key2, key1] and refresh once after expiry.
    advanceTime(2 * minute)

    const rotatedAuth = createAuth({
      database: app.database.database,
      oauth: { acme: { ...app.provider.config, tokenEncryptionKey: [key2, key1] } },
      rateLimit: false
    })

    const token1 = await rotatedAuth.getOAuthAccessToken(account!.id)
    expect(token1).toBe("access-token-2")

    // Retire key1 completely: next refresh MUST still succeed because the retained refresh token
    // was re-encrypted under key2 during the first refresh.
    advanceTime(2 * minute)

    const retiredOldKeyAuth = createAuth({
      database: app.database.database,
      oauth: { acme: { ...app.provider.config, tokenEncryptionKey: key2 } },
      rateLimit: false
    })

    const token2 = await retiredOldKeyAuth.getOAuthAccessToken(account!.id)
    expect(token2).toBe("access-token-3")

    // With an unrelated key, decrypting reports that the token encryption key has changed.
    const wrongKeyAuth = createAuth({
      database: app.database.database,
      oauth: { acme: { ...app.provider.config, tokenEncryptionKey: "z".repeat(32) } },
      rateLimit: false
    })

    await expect(wrongKeyAuth.getOAuthAccessToken(account!.id)).rejects.toThrow(
      "the token encryption key has changed"
    )
  })

  test("re-encrypts retained refresh token under primary key on repeat OAuth sign-in when provider omits refresh_token", async () => {
    advanceTime(0)

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      createDatabase: createSQLiteDatabase,
      rateLimit: false
    })

    openDatabases.push(app.database)

    // First sign-in under key1 stores a refresh token.
    app.provider.config.tokenEncryptionKey = key1
    app.provider.tokenResponse = { refresh_token: "signin-refresh-token", expires_in: 60 }

    const browser = app.openBrowser()

    expect(
      await signInWithOAuth(app, browser, { id: "repeat-user-1", emailAddress: "rep@example.com" })
    ).toBe("ok")

    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))

    // Rotate to [key2, key1] and perform a repeat sign-in where the provider omits refresh_token.
    app.provider.config.tokenEncryptionKey = [key2, key1]
    app.provider.tokenResponse = { expires_in: 60 }

    const browser2 = app.openBrowser()

    expect(
      await signInWithOAuth(app, browser2, { id: "repeat-user-1", emailAddress: "rep@example.com" })
    ).toBe("ok")

    // Retire key1 completely: refreshing after expiry MUST still succeed because repeat sign-in
    // re-encrypted the retained refresh token under key2.
    advanceTime(2 * minute)

    const retiredOldKeyAuth = createAuth({
      database: app.database.database,
      oauth: { acme: { ...app.provider.config, tokenEncryptionKey: key2 } },
      rateLimit: false
    })

    expect(await retiredOldKeyAuth.getOAuthAccessToken(account!.id)).toBe("access-token-3")
  })

  test.each(["refresh", "repeat sign-in"])(
    "moves both tokens from clientSecret to a dedicated key on %s",
    async (move) => {
      advanceTime(0)

      const app = await createTestApp({
        methods: allMethodsWithOAuth,
        createDatabase: createSQLiteDatabase,
        rateLimit: false
      })

      openDatabases.push(app.database)
      app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
      const browser = app.openBrowser()
      expect(await signInWithOAuth(app, browser)).toBe("ok")
      const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))

      app.provider.config.tokenEncryptionKey = key1
      expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-1")
      app.provider.tokenResponse = { expires_in: 3600 }

      if (move === "refresh") {
        advanceTime(hour)
        expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-2")
      } else {
        expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
      }

      // Only the dedicated key can read them now.
      app.provider.config.clientSecret = "new-client-secret"
      expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-2")
      advanceTime(hour)
      expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-3")
      expect(app.provider.tokenRequests.at(-1)!.body.refresh_token).toBe("refresh-token")
    }
  )

  test("does not overwrite a concurrently refreshed OAuth refresh token during repeat sign-in re-encryption", async () => {
    advanceTime(0)

    const app = await createTestApp({
      methods: allMethodsWithOAuth,
      createDatabase: createSQLiteDatabase,
      rateLimit: false
    })

    openDatabases.push(app.database)

    app.provider.config.tokenEncryptionKey = key1
    app.provider.tokenResponse = { refresh_token: "initial-refresh-token", expires_in: 60 }

    const browser = app.openBrowser()

    expect(
      await signInWithOAuth(app, browser, { id: "race-user-1", emailAddress: "race@example.com" })
    ).toBe("ok")

    const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))

    // Rotate to [key2, key1] and prepare a repeat sign-in whose provider response omits refresh_token.
    app.provider.config.tokenEncryptionKey = [key2, key1]
    app.provider.tokenResponse = { expires_in: 60 }

    // Intercept the repeat sign-in's pre-transaction refresh-token read and run a concurrent
    // token refresh that stores a newer refresh token before the callback transaction commits.
    const db = app.database.database as DatabaseAdapter
    const originalFindOne = db.findOne.bind(db)
    let simulatedConcurrentRefresh = false

    const findOneSpy = vi.spyOn(db, "findOne").mockImplementation(async (table, input) => {
      const result = await originalFindOne(table as never, input as never)

      if (
        !simulatedConcurrentRefresh &&
        table === "oauthAccount" &&
        input.select.length === 1 &&
        input.select[0] === "refreshToken"
      ) {
        simulatedConcurrentRefresh = true
        advanceTime(2 * minute)

        app.provider.tokenResponse = {
          refresh_token: "concurrently-rotated-refresh-token",
          expires_in: 60
        }

        const rotatedAuth = createAuth({
          database: db,
          oauth: { acme: { ...app.provider.config, tokenEncryptionKey: [key2, key1] } },
          rateLimit: false
        })

        await rotatedAuth.getOAuthAccessToken(account!.id)
      }

      return result
    })

    try {
      const browser2 = app.openBrowser()

      expect(
        await signInWithOAuth(app, browser2, {
          id: "race-user-1",
          emailAddress: "race@example.com"
        })
      ).toBe("ok")
    } finally {
      findOneSpy.mockRestore()
    }

    expect(simulatedConcurrentRefresh).toBe(true)

    // The stored refresh token must still be the concurrently refreshed one, not the stale
    // re-encrypted initial token, and it must already be decryptable under key2 alone.
    const stored = await db.findOne("oauthAccount", {
      where: { id: account!.id },
      select: ["refreshToken"]
    })

    expect(stored?.refreshToken).not.toBeNull()

    const decrypted = await decryptToken(
      { ...app.provider.config, tokenEncryptionKey: key2 },
      stored!.refreshToken!,
      "race-user-1",
      "refresh"
    )

    expect(decrypted).toBe("concurrently-rotated-refresh-token")
  })

  test("rejects empty, undefined-containing, sparse, and invalid tokenEncryptionKey arrays at startup", () => {
    const base = createProviderServer().config
    const sparse: string[] = [key1]
    sparse.length = 2

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: { acme: { ...base, tokenEncryptionKey: [] } }
      })
    ).toThrow("oauth.acme.tokenEncryptionKey must not be empty")

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: { acme: { ...base, tokenEncryptionKey: [undefined as unknown as string] } }
      })
    ).toThrow("oauth.acme.tokenEncryptionKey must have at least 32 characters")

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: { acme: { ...base, tokenEncryptionKey: sparse } }
      })
    ).toThrow("oauth.acme.tokenEncryptionKey must have at least 32 characters")

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: {
          acme: {
            ...base,
            tokenEncryptionKey: [key1, 123 as unknown as string]
          }
        }
      })
    ).toThrow("oauth.acme.tokenEncryptionKey must have at least 32 characters")
  })

  test("accepts 32-char tokenEncryptionKey string and rotation array", () => {
    const exact = "k".repeat(32)
    const older = "m".repeat(32)
    const base = createProviderServer().config

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: { acme: { ...base, tokenEncryptionKey: exact } }
      })
    ).not.toThrow()

    expect(() =>
      createAuth({
        database: new DocumentDatabase(),
        oauth: { acme: { ...base, tokenEncryptionKey: [exact, older] } }
      })
    ).not.toThrow()
  })
})

// =============================================================================
// 8. HIBP password check: Add-Padding, AbortSignal, ignore :0, fail closed
// =============================================================================
describe("8. HIBP password strength check hardening", () => {
  test("sends Add-Padding: true, passes AbortSignal, ignores :0 padded entries, and rejects > 0 matches", async () => {
    const candidate = "correct-horse-battery-staple-99"
    const sha1Hex = createHash("sha1").update(candidate).digest("hex").toUpperCase()
    const prefix = sha1Hex.slice(0, 5)
    const suffix = sha1Hex.slice(5)

    const calls: { url: string; init?: RequestInit }[] = []

    // Case 1: response contains the exact suffix with :0 (padded fake entry) -> must be accepted (true).
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(`${suffix}:0\r\n${"F".repeat(35)}:999\r\n`, { status: 200 })
    })

    expect(await verifyUserPasswordStrength(candidate)).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(`https://api.pwnedpasswords.com/range/${prefix.toLowerCase()}`)
    expect(new Headers(calls[0]!.init?.headers).get("Add-Padding")).toBe("true")
    expect(calls[0]!.init?.signal).toBeInstanceOf(AbortSignal)

    // Case 2: response contains the exact suffix with count > 0 -> must be rejected (false).
    vi.stubGlobal(
      "fetch",
      async () => new Response(`${suffix}:0\r\n${suffix}:5\r\n`, { status: 200 })
    )

    expect(await verifyUserPasswordStrength(candidate)).toBe(false)

    // Case 3: timeout / abort rejects -> fails closed by throwing.
    vi.stubGlobal("fetch", async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError")
    })

    await expect(verifyUserPasswordStrength(candidate)).rejects.toThrow(/failed to send request/)
  })
})

// =============================================================================
// 9. Drizzle withDriverError strips .params while preserving constraint errors
// =============================================================================
describe("9. Drizzle withDriverError strips .params while preserving constraint detection", () => {
  test("strips non-configurable .params from direct driver errors and wrapped causes while preserving error code", async () => {
    const sentinel = "top-secret-bind-param-42"

    // Case 1: direct driver error (no cause) with non-configurable .params and .code.
    const directError = new Error("direct driver error")

    Object.defineProperty(directError, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    Object.defineProperty(directError, "code", { value: "42P01", enumerable: true })

    const directDb = {
      execute: async () => {
        throw directError
      },
      transaction: async () => {
        throw directError
      },
      refreshMaterializedView: () => {}
    }

    const directAdapter = drizzleAdapter(directDb)

    const caughtDirect = await directAdapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    expect(caughtDirect).toBeInstanceOf(Error)
    expect("params" in (caughtDirect as object)).toBe(false)
    expect(Object.getOwnPropertyNames(caughtDirect as object)).not.toContain("params")
    expect(JSON.stringify(caughtDirect)).not.toContain(sentinel)
    expect(String(caughtDirect)).not.toContain(sentinel)
    expect((caughtDirect as { code?: string }).code).toBe("42P01")

    // Case 2: DrizzleQueryError-shaped wrapper whose cause ALSO carries non-configurable .params.
    const innerError = new Error("inner driver error")

    Object.defineProperty(innerError, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    Object.defineProperty(innerError, "code", { value: "23505", enumerable: true })

    const wrapperError = new Error("wrapper error", { cause: innerError })

    Object.defineProperty(wrapperError, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    const wrappedDb = {
      execute: async () => {
        throw wrapperError
      },
      transaction: async () => {
        throw wrapperError
      },
      refreshMaterializedView: () => {}
    }

    const wrappedAdapter = drizzleAdapter(wrappedDb)

    const caughtWrapped = await wrappedAdapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    // The code says that it's a constraint, whatever the message is.
    expect(caughtWrapped).toBeInstanceOf(DatabaseConstraintError)
    expect((caughtWrapped as Error).message).toBe("inner driver error")
    const { cause } = caughtWrapped as Error
    expect(cause).toBeInstanceOf(Error)

    for (const error of [caughtWrapped, cause]) {
      expect("params" in (error as object)).toBe(false)
      expect(Object.getOwnPropertyNames(error as object)).not.toContain("params")
      expect(JSON.stringify(error)).not.toContain(sentinel)
    }

    expect((cause as { code?: string }).code).toBe("23505")
  })

  test("preserves DatabaseConstraintError detection on PGlite unique violation without leaking params", async () => {
    const client = new PGlite({
      loadDataDir: await openAsBlob(inject("emptyPostgresFile")),
      parsers: { [types.INT8]: (value) => value }
    })

    closeCallbacks.push(() => client.close())

    await client.exec(
      generateSQL({
        dialect: "postgresql",
        authMethods: { password: true, passkey: false, signinCode: false, oauth: false },
        passkeyOnly: false,
        twoFactor: false,
        twoFactorTOTP: false,
        emailAddress: true,
        phoneNumber: false,
        username: false,
        ipCountry: false,
        rateLimitsInDatabase: false
      })
    )

    const db = drizzlePGlite({ client, paramsInErrors: true })
    const adapter = drizzleAdapter(db)
    const now = new Date()

    await adapter.insert("user", {
      values: { id: "u1", emailAddress: "dup@example.com", createdAt: now, updatedAt: now }
    })

    const duplicateError = await adapter
      .insert("user", {
        values: { id: "u2", emailAddress: "dup@example.com", createdAt: now, updatedAt: now }
      })
      .catch((error: unknown) => error)

    expect(duplicateError).toBeInstanceOf(DatabaseConstraintError)
    expect("params" in (duplicateError as object)).toBe(false)
  })

  test("preserves non-enumerable code/errno on plain-object clones and handles cyclic causes", async () => {
    const sentinel = "plain-secret-param"

    // Plain object with non-configurable params and non-enumerable Postgres retry code "40001".
    const plainError: Record<string, unknown> = { message: "serialization failure" }

    Object.defineProperty(plainError, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    Object.defineProperty(plainError, "code", { value: "40001", enumerable: false })
    Object.defineProperty(plainError, "errno", { value: 40001, enumerable: false })

    const plainDb = {
      execute: async () => {
        throw plainError
      },
      transaction: async () => {
        throw plainError
      },
      refreshMaterializedView: () => {}
    }

    const plainAdapter = drizzleAdapter(plainDb)

    const caughtPlain = await plainAdapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    expect("params" in (caughtPlain as object)).toBe(false)
    expect(JSON.stringify(caughtPlain)).not.toContain(sentinel)
    expect((caughtPlain as { code?: string }).code).toBe("40001")
    expect((caughtPlain as { errno?: number }).errno).toBe(40001)

    // Cyclic cause chain does not recurse infinitely and still strips .params.
    const cycleA = new Error("cycle-a") as Error & { cause?: unknown; params?: unknown }
    const cycleB = new Error("cycle-b") as Error & { cause?: unknown; params?: unknown }
    cycleA.cause = cycleB
    cycleB.cause = cycleA

    Object.defineProperty(cycleA, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    Object.defineProperty(cycleB, "params", {
      value: [sentinel],
      enumerable: true,
      configurable: false
    })

    const cyclicDb = {
      execute: async () => {
        throw cycleA
      },
      transaction: async () => {
        throw cycleA
      },
      refreshMaterializedView: () => {}
    }

    const cyclicAdapter = drizzleAdapter(cyclicDb)

    const caughtCyclic = await cyclicAdapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    expect(caughtCyclic).toBeInstanceOf(Error)
    expect("params" in (caughtCyclic as object)).toBe(false)

    const nestedCause = (caughtCyclic as Error & { cause?: Error }).cause
    expect(nestedCause).toBeInstanceOf(Error)
    expect("params" in (nestedCause as object)).toBe(false)

    const cyclicBackRef = (nestedCause as Error & { cause?: Error }).cause
    expect(cyclicBackRef).toBe(caughtCyclic)
    expect("params" in (cyclicBackRef as object)).toBe(false)
  })
})

// =============================================================================
// 11. General CBOR extension map parser & completeAccountDeletion FK ordering
// =============================================================================
describe("11. General CBOR extension parser and completeAccountDeletion FK ordering", () => {
  test("parses multi-key CBOR extensions (hmac-secret, credProps, prf) with and without credProtect", () => {
    // { "hmac-secret": true, "credProps": { "rk": true }, "prf": { "enabled": true, "v": [1, -1, 1.5] } }
    const multiKeyWithoutCredProtect = Buffer.concat([
      Buffer.from([0xa3]), // map(3)
      // "hmac-secret": true
      Buffer.from([0x6b]),
      Buffer.from("hmac-secret"),
      Buffer.from([0xf5]),
      // "credProps": { "rk": true }
      Buffer.from([0x69]),
      Buffer.from("credProps"),
      Buffer.from([0xa1, 0x62]),
      Buffer.from("rk"),
      Buffer.from([0xf5]),
      // "prf": { "enabled": true, "v": [1, -1, 1.5 (float16)] }
      Buffer.from([0x63]),
      Buffer.from("prf"),
      Buffer.from([0xa2, 0x67]),
      Buffer.from("enabled"),
      Buffer.from([0xf5, 0x61]),
      Buffer.from("v"),
      Buffer.from([0x83, 0x01, 0x20, 0xf9, 0x3e, 0x00])
    ])

    const parsed1 = parseAuthenticatorData(
      buildAuthenticatorDataWithExtensions(multiKeyWithoutCredProtect)
    )

    expect(parsed1.credentialProtectionPolicy).toBe(credentialProtectionPolicyUndefined)

    // { "hmac-secret": true, "credProtect": 3, "credProps": { "rk": true } }
    const multiKeyWithCredProtect = Buffer.concat([
      Buffer.from([0xa3]), // map(3)
      Buffer.from([0x6b]),
      Buffer.from("hmac-secret"),
      Buffer.from([0xf5]),
      Buffer.from([0x6b]),
      Buffer.from("credProtect"),
      Buffer.from([0x03]),
      Buffer.from([0x69]),
      Buffer.from("credProps"),
      Buffer.from([0xa1, 0x62]),
      Buffer.from("rk"),
      Buffer.from([0xf5])
    ])

    const parsed2 = parseAuthenticatorData(
      buildAuthenticatorDataWithExtensions(multiKeyWithCredProtect)
    )

    expect(parsed2.credentialProtectionPolicy).toBe(
      credentialProtectionPolicyUserVerificationRequired
    )

    // Empty CBOR map {}
    const parsedEmpty = parseAuthenticatorData(
      buildAuthenticatorDataWithExtensions(Buffer.from([0xa0]))
    )

    expect(parsedEmpty.credentialProtectionPolicy).toBe(credentialProtectionPolicyUndefined)
  })

  test("rejects malformed, truncated, trailing, deeply nested, or invalid credProtect CBOR extensions", () => {
    const invalidExtensions: [string, Uint8Array][] = [
      ["empty extensions", new Uint8Array()],
      ["non-map top-level integer", Buffer.from([0x01])],
      ["indefinite-length map", Buffer.from([0xbf, 0xff])],
      ["truncated map missing value", Buffer.from([0xa1, 0x61, 0x61])],
      ["truncated text string", Buffer.from([0xa1, 0x65, 0x61, 0x62])],
      ["invalid UTF-8 in text string", Buffer.from([0xa1, 0x62, 0xff, 0xfe, 0xf5])],
      ["trailing bytes after map", Buffer.from([0xa0, 0x00])],
      [
        "deeply nested arrays (> maxCborDepth 8)",
        Buffer.from([0xa1, 0x61, 0x61, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x01])
      ],
      [
        "duplicate credProtect key",
        Buffer.concat([
          Buffer.from([0xa2]),
          Buffer.from([0x6b]),
          Buffer.from("credProtect"),
          Buffer.from([0x03]),
          Buffer.from([0x6b]),
          Buffer.from("credProtect"),
          Buffer.from([0x03])
        ])
      ],
      [
        "invalid credProtect value (0)",
        Buffer.concat([Buffer.from([0xa1, 0x6b]), Buffer.from("credProtect"), Buffer.from([0x00])])
      ],
      [
        "invalid credProtect value (4)",
        Buffer.concat([Buffer.from([0xa1, 0x6b]), Buffer.from("credProtect"), Buffer.from([0x04])])
      ],
      [
        "non-uint credProtect value",
        Buffer.concat([Buffer.from([0xa1, 0x6b]), Buffer.from("credProtect"), Buffer.from([0xf5])])
      ],
      ["non-text top-level extension key (uint 1)", Buffer.from([0xa1, 0x01, 0xf5])],
      [
        "duplicate non-credProtect extension key",
        Buffer.concat([
          Buffer.from([0xa2]),
          Buffer.from([0x6b]),
          Buffer.from("hmac-secret"),
          Buffer.from([0xf5]),
          Buffer.from([0x6b]),
          Buffer.from("hmac-secret"),
          Buffer.from([0xf4])
        ])
      ]
    ]

    for (const [, bytes] of invalidExtensions) {
      expect(() => parseAuthenticatorData(buildAuthenticatorDataWithExtensions(bytes))).toThrow()
    }

    // 0-byte credentialId is rejected by parseAuthenticatorData.
    expect(() =>
      parseAuthenticatorData(Buffer.from(buildAuthenticatorDataWithZeroCredentialId(), "base64"))
    ).toThrow("invalid credential id size")
  })

  describe.each<{ name: string; createDatabase: CreateTestDatabase }>([
    { name: "SQLite (FKs ON)", createDatabase: createSQLiteDatabase },
    { name: "SQLite (FKs OFF)", createDatabase: createSQLiteDatabaseWithoutForeignKeys },
    { name: "Postgres (FKs ON)", createDatabase: createDrizzlePostgresDatabase }
  ])("completeAccountDeletion on $name", ({ createDatabase }) => {
    test("deletes user and all child records (passkey, oauth, 2FA, recovery codes, sessions, verifications)", async () => {
      const app: TestApp = await createTestApp({
        methods: allMethodsWithOAuth,
        phoneNumber: true,
        twoFactor: { methods: ["totp", "email_code"], encryptionKey: totpEncryptionKey },
        createDatabase,
        rateLimit: false
      })

      openDatabases.push(app.database)

      const browser = app.openBrowser()
      await signUp(app, browser)

      // Add a second session, passkey, OAuth account, 2FA TOTP + recovery codes, and a pending verification.
      const secondBrowser = app.openBrowser()
      await expectOk(secondBrowser.run("sign_in", { emailAddress, password }))

      const passkey = createPasskey()
      await registerPasskey(app, browser, passkey)
      expect(await connectOAuthAccount(app, browser, { id: "oauth-user-1" })).toBe("ok")

      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, browser)
      const { totpKey } = await verifyTwoFactorRegistration(app, browser, "totp")

      // Start an extra pending verification on the second browser.
      await expectOk(secondBrowser.run("start_email_address_update"))

      // Now delete the account (advance 30s so TOTP replay protection accepts a fresh step).
      advanceTime(30 * second)
      await expectOk(browser.run("start_account_deletion"))
      await expectOk(browser.run("verify_identity_verification_user_password", { password }))
      await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))
      await expectOk(browser.run("confirm_account_deletion"))

      for (const table of [
        "user",
        "session",
        "verification",
        "passkey",
        "oauth_account",
        "two_factor",
        "recovery_code"
      ]) {
        expect(await app.database.count(table)).toBe(0)
      }
    })
  })
})
