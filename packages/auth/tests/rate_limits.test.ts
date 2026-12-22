import { describe, expect, test, vi } from "vitest"
import { getClientIPAddressRateLimitKey, Limit } from "../src/ratelimit"
import {
  advanceTime,
  type Browser,
  createTestApp,
  day,
  expectOk,
  minute,
  newPassword,
  password,
  signUp,
  type TestApp,
  verifySignupEmailAddress
} from "./helpers/app"

const emailAddress = "user@example.com"
type Attempt = () => Promise<string>

interface LimitCase {
  name: string
  refill: number
  prepare: (app: TestApp, browser: Browser) => Promise<Attempt>
}

const cases: LimitCase[] = [
  {
    name: "sign-up codes, per email address",
    refill: 30 * minute,
    prepare: async (_, browser) => () => browser.run("start_signup", { emailAddress })
  },
  {
    name: "sign-up code attempts",
    refill: minute,
    async prepare(_, browser) {
      await expectOk(browser.run("start_signup", { emailAddress }))
      return () =>
        browser.run("verify_signup_email_address_verification_code", { verificationCode: "x" })
    }
  },
  {
    name: "password attempts",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => browser.run("sign_in", { emailAddress, password: "wrong password" })
    }
  },
  {
    name: "sign-in codes",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => app.openBrowser().run("start_email_code_signin", { emailAddress })
    }
  },
  {
    name: "sign-in code attempts",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      return () => browser.run("verify_email_code_signin_email_code", { emailCode: "A" })
    }
  },
  {
    name: "password reset codes",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => app.openBrowser().run("start_password_reset", { emailAddress })
    }
  },
  {
    name: "password reset code attempts",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_password_reset", { emailAddress }))
      return () => browser.run("verify_password_reset_email_code", { emailCode: "A" })
    }
  },
  {
    name: "codes to confirm it's you",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      return () => browser.run("issue_identity_verification_email_code")
    }
  },
  {
    name: "attempts to confirm it's you",
    refill: minute,
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      await expectOk(browser.run("issue_identity_verification_email_code"))
      return () => browser.run("verify_identity_verification_email_code", { emailCode: "A" })
    }
  }
]

describe.each(cases)("$name", ({ refill, prepare }) => {
  test.each(["database", "memory"] as const)("allows 5, then refills (%s)", async (rateLimit) => {
    advanceTime(0)
    const app = await createTestApp({ rateLimit })
    const attempt = await prepare(app, app.openBrowser())

    for (let index = 0; index < 5; index++) {
      expect(await attempt()).not.toBe("rate_limited")
    }

    expect(await attempt()).toBe("rate_limited")
    advanceTime(refill - 1000)
    expect(await attempt()).toBe("rate_limited")
    advanceTime(1000)
    expect(await attempt()).not.toBe("rate_limited")
    expect(await attempt()).toBe("rate_limited")
  })
})

test("limits how often a password can be set", async () => {
  const blocked = new Set<string>()
  const app = await createTestApp({ rateLimit: (key) => !blocked.has(key.split(":")[0]!) })
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, emailAddress)

  blocked.add("userSetPasswordRateLimit")
  expect(await browser.run("set_signup_password", { password })).toBe("rate_limited")
  blocked.clear()
  await expectOk(browser.run("set_signup_password", { password }))

  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("verify_password_update_user_password", { password }))
  await expectOk(browser.run("start_password_reset", { emailAddress }))

  await expectOk(
    browser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  blocked.add("userSetPasswordRateLimit")

  expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
    "rate_limited"
  )

  expect(await browser.run("set_password_reset_new_password", { newPassword })).toBe("rate_limited")
})

test("limits the other emails, codes and passwords", async () => {
  let allowed = true
  const app = await createTestApp({ rateLimit: () => allowed })
  const browser = app.openBrowser()

  async function expectLimited(run: () => Promise<string>) {
    allowed = false
    expect(await run()).toBe("rate_limited")
    allowed = true
    await expectOk(run())
  }

  const newEmailAddress = "new@example.com"
  await expectOk(browser.run("start_signup", { emailAddress }))
  await expectLimited(() => browser.run("send_signup_email_address_verification_code"))
  await signUp(app, browser)

  await expectOk(browser.run("start_email_address_update"))

  await expectLimited(() => browser.run("verify_email_address_update_user_password", { password }))

  await expectLimited(() =>
    browser.run("set_email_address_update_new_email_address", { newEmailAddress })
  )

  await expectLimited(() =>
    browser.run("send_email_address_update_new_email_address_verification_code")
  )

  await expectLimited(() =>
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  )

  await expectOk(browser.run("start_password_update"))
  await expectLimited(() => browser.run("verify_password_update_user_password", { password }))
  await expectOk(browser.run("start_account_deletion"))
  await expectLimited(() => browser.run("verify_account_deletion_user_password", { password }))
})

test("sign-in and password reset codes share a limit", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())

  for (let index = 0; index < 5; index++) {
    await expectOk(app.openBrowser().run("start_email_code_signin", { emailAddress }))
  }

  expect(await app.openBrowser().run("start_password_reset", { emailAddress })).toBe("rate_limited")
})

test("one person's limit doesn't affect another", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })
  const browser = app.openBrowser()

  for (let index = 0; index < 6; index++) {
    await browser.run("sign_in", { emailAddress, password: "wrong password" })
  }

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
  expect(await browser.run("sign_in", { emailAddress: "other@example.com", password })).toBe("ok")
})

test("rateLimit can be your own function", async () => {
  const rateLimit = vi.fn(async (_key: string) => true)
  const app = await createTestApp({ rateLimit })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  expect(rateLimit).toHaveBeenCalledWith(`unverifiedEmailAddressEmailRateLimit:${emailAddress}`)
  rateLimit.mockResolvedValue(false)
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
  expect(rateLimit).toHaveBeenLastCalledWith(`userPasswordAuthenticationRateLimit:${userId}`)
  expect(await app.database.tables()).not.toContain("rate_limit")
})

test("rateLimit: false turns every limit off", async () => {
  const app = await createTestApp({ rateLimit: false })
  const browser = app.openBrowser({ headers: { "X-Real-IP": "203.0.113.1" } })
  const attempts = Array.from({ length: 120 }, () => browser.run("start_signup", { emailAddress }))
  expect(new Set(await Promise.all(attempts))).toEqual(new Set(["ok"]))
})

test("counts simultaneous attempts", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())

  const attempts = Array.from({ length: 10 }, () =>
    app.openBrowser().run("sign_in", { emailAddress, password: "wrong password" })
  )

  const results = await Promise.all(attempts)
  expect(results.filter((result) => result === "incorrect_password")).toHaveLength(5)
  expect(results.filter((result) => result === "rate_limited")).toHaveLength(5)
})

test("limits requests to 100 a second per IP address", async () => {
  advanceTime(0)
  const app = await createTestApp({ clientIPAddressHeader: "CF-Connecting-IP" })

  const send = async (clientIPAddress: string) => {
    const request = new Request("https://example.com/api/auth/action", {
      method: "OPTIONS",
      headers: { "CF-Connecting-IP": clientIPAddress }
    })

    return (await app.auth.handleRequest({ request })).status
  }

  for (let index = 0; index < 100; index++) {
    expect(await send("203.0.113.1")).toBe(204)
  }

  expect(await send("203.0.113.1")).toBe(429)
  expect(await send("203.0.113.2")).toBe(204)
  advanceTime(1000)
  expect(await send("203.0.113.1")).toBe(204)
})

test("counts an IPv6 network as one IP address", async () => {
  advanceTime(0)
  const app = await createTestApp()

  const send = async (clientIPAddress: string) => {
    const request = new Request("https://example.com/api/auth/action", {
      method: "OPTIONS",
      headers: { "X-Real-IP": clientIPAddress }
    })

    return (await app.auth.handleRequest({ request })).status
  }

  for (let index = 0; index < 100; index++) {
    expect(await send(`2001:db8:1:2:${index}::1`)).toBe(204)
  }

  expect(await send("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(429)
  expect(await send("2001:0DB8:0001:0002::")).toBe(429)
  expect(await send("2001:db8:1:3::1")).toBe(204)
})

test.each([
  ["203.0.113.1", "203.0.113.1"],
  ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
  ["2001:0DB8:0001:0002:0003:0004:0005:0006", "2001:db8:1:2::/64"],
  ["2001:db8::1", "2001:db8:0:0::/64"],
  ["2001:db8:0:0:1::", "2001:db8:0:0::/64"],
  ["2001::1:2:3:4:5:6", "2001:0:1:2::/64"],
  ["::1", "0:0:0:0::/64"],
  ["::", "0:0:0:0::/64"],
  // IPv4 addresses written as IPv6 aren't one network.
  ["::ffff:203.0.113.1", "::ffff:203.0.113.1"],
  ["fe80::1%eth0", "fe80::1%eth0"],
  ["203.0.113.1:8080", "203.0.113.1:8080"],
  ["not an address", "not an address"],
  ["", ""]
])("the IP address %j is counted as %j", (clientIPAddress, key) => {
  expect(getClientIPAddressRateLimitKey(clientIPAddress)).toBe(key)
})

test("never refills past the maximum", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await browser.run("sign_in", { emailAddress, password: "wrong password" })
  advanceTime(day)

  for (let index = 0; index < 5; index++) {
    expect(await browser.run("sign_in", { emailAddress, password: "wrong password" })).toBe(
      "incorrect_password"
    )
  }

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
})

test("the memory limit forgets the least recently used keys", () => {
  const limit = new Limit(2, 1, minute)
  expect(limit.consume("a")).toBe(true)
  expect(limit.consume("b")).toBe(true)
  expect(limit.consume("a")).toBe(false)
  expect(limit.consume("c")).toBe(true)
  expect(limit.consume("a")).toBe(false)
  expect(limit.consume("b")).toBe(true)
})
