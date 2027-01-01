import { generateHOTP } from "../../src/totp"
import type { TOTPAlgorithm, TwoFactorMethod } from "../../src/index"
import { type Browser, expectOk, password, type TestApp } from "./app"

const base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

export function decodeTOTPKey(totpKey: string): Uint8Array {
  const bits = Array.from(totpKey, (character) =>
    base32Alphabet.indexOf(character).toString(2).padStart(5, "0")
  ).join("")

  return Uint8Array.from(bits.match(/.{8}/g)!, (byte) => Number.parseInt(byte, 2))
}

// What an authenticator app shows for a key. Ours has a different length for each algorithm.
export function getTOTP(totpKey: string, millisecondsLater = 0): string {
  const key = decodeTOTPKey(totpKey)
  const algorithm: TOTPAlgorithm = key.length === 32 ? "SHA256" : "SHA1"
  return generateHOTP({ algorithm, key }, Math.floor((Date.now() + millisecondsLater) / 30_000), 6)
}

export interface TwoFactorAccount {
  recoveryCodes: string[] | undefined
  // Empty for other methods.
  totpKey: string
}

export async function getTOTPKey(browser: Browser): Promise<string> {
  const result = await browser.sendAction("issue_two_factor_registration_totp_key")

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return result.values.totpKey
}

// Skips setting them up, for every user. An authenticator app has no key, so its codes don't work.
export async function setTwoFactorMethods(app: TestApp, methods: TwoFactorMethod[]): Promise<void> {
  await app.database.query("DELETE FROM two_factor")
  const { storage } = app.database.ids.twoFactor
  const createdAt = app.database.toSQLDate(0)

  for (const method of methods) {
    const id = storage === "uuid" ? "GEN_RANDOM_UUID()" : `CAST(id AS TEXT) || '_${method}'`

    await app.database.query(
      storage === "integer"
        ? `INSERT INTO two_factor (user_id, method, created_at) SELECT id, '${method}', ${createdAt} FROM user`
        : `INSERT INTO two_factor (id, user_id, method, created_at) SELECT ${id}, id, '${method}', ${createdAt} FROM user`
    )
  }

  await app.database.query(
    `UPDATE user SET two_factor_enabled = ${methods.length > 0 ? "TRUE" : "FALSE"}`
  )
}

// What the user set up. The stored flag always has to agree with it.
export async function getTwoFactorMethods(
  app: TestApp,
  userId: string
): Promise<TwoFactorMethod[]> {
  const twoFactorMethods = await app.auth.getUserTwoFactorMethods(userId)
  const { twoFactorEnabled } = await app.auth.getUser(userId)

  if (twoFactorEnabled !== twoFactorMethods.length > 0) {
    throw new Error(`expected twoFactorEnabled to be ${String(!twoFactorEnabled)}`)
  }

  return twoFactorMethods
}

// Expects a verified registration session.
export async function verifyTwoFactorRegistration(
  app: TestApp,
  browser: Browser,
  method: TwoFactorMethod
): Promise<TwoFactorAccount> {
  let totpKey = ""
  let result

  if (method === "totp") {
    totpKey = await getTOTPKey(browser)

    result = await browser.sendAction("verify_two_factor_registration_totp", {
      totp: getTOTP(totpKey)
    })
  } else if (method === "email_code") {
    await expectOk(browser.run("issue_two_factor_registration_email_code"))

    result = await browser.sendAction("verify_two_factor_registration_email_code", {
      emailCode: app.lastCode("sendTwoFactorEmailCode")
    })
  } else {
    await expectOk(browser.run("issue_two_factor_registration_phone_code"))

    result = await browser.sendAction("verify_two_factor_registration_phone_code", {
      phoneCode: app.lastCode("sendTwoFactorPhoneCode")
    })
  }

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return { recoveryCodes: result.values.recoveryCodes, totpKey }
}

export async function verifySecondStep(
  app: TestApp,
  browser: Browser,
  method: TwoFactorMethod,
  totpKey: string,
  values: { rememberDevice?: boolean } = {}
): Promise<string> {
  if (method === "totp") {
    return await browser.run("verify_two_factor_verification_totp", {
      totp: getTOTP(totpKey),
      ...values
    })
  }

  if (method === "email_code") {
    await expectOk(browser.run("issue_two_factor_verification_email_code"))

    return await browser.run("verify_two_factor_verification_email_code", {
      emailCode: app.lastCode("sendTwoFactorEmailCode"),
      ...values
    })
  }

  await expectOk(browser.run("issue_two_factor_verification_phone_code"))

  return await browser.run("verify_two_factor_verification_phone_code", {
    phoneCode: app.lastCode("sendTwoFactorPhoneCode"),
    ...values
  })
}

export async function verifyIdentityWithRecoveryCode(
  browser: Browser,
  recoveryCode: string,
  userPassword: string = password
): Promise<void> {
  await expectOk(
    browser.run("verify_identity_verification_user_password", { password: userPassword })
  )

  await expectOk(browser.run("verify_identity_verification_recovery_code", { recoveryCode }))
}
