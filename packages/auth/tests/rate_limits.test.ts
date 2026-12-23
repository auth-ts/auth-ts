import { describe, expect, test, vi } from "vitest"
import {
  DatabaseRefillLimit,
  getClientIPAddressRateLimitKey,
  Limit,
  MemoryLimit
} from "../src/ratelimit"
import { createSharedServer } from "../src/server"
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
import { DocumentDatabase } from "./helpers/document_database"

const emailAddress = "user@example.com"
type Attempt = () => Promise<string>

interface LimitCase {
  name: string
  prepare: (app: TestApp, browser: Browser) => Promise<Attempt>
}

const cases: LimitCase[] = [
  {
    name: "sign-up code attempts",
    async prepare(_, browser) {
      await expectOk(browser.run("start_signup", { emailAddress }))
      return () =>
        browser.run("verify_signup_email_address_verification_code", { verificationCode: "x" })
    }
  },
  {
    name: "password attempts",
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => browser.run("sign_in", { emailAddress, password: "wrong password" })
    }
  },
  {
    name: "sign-in codes",
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => app.openBrowser().run("start_email_code_signin", { emailAddress })
    }
  },
  {
    name: "sign-in code attempts",
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      return () => browser.run("verify_email_code_signin_email_code", { emailCode: "A" })
    }
  },
  {
    name: "password reset codes",
    async prepare(app, browser) {
      await signUp(app, browser)
      return () => app.openBrowser().run("start_password_reset", { emailAddress })
    }
  },
  {
    name: "password reset code attempts",
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_password_reset", { emailAddress }))
      return () => browser.run("verify_password_reset_email_code", { emailCode: "A" })
    }
  },
  {
    name: "codes to confirm it's you",
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      return () => browser.run("issue_identity_verification_email_code")
    }
  },
  {
    name: "attempts to confirm it's you",
    async prepare(app, browser) {
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      await expectOk(browser.run("issue_identity_verification_email_code"))
      return () => browser.run("verify_identity_verification_email_code", { emailCode: "A" })
    }
  }
]

describe.each(cases)("$name", ({ prepare }) => {
  const count = 5
  const quiet = 5 * minute

  test.each(["database", "memory"] as const)(
    "are refused at the limit, until there were none for a while (%s)",
    async (rateLimit) => {
      advanceTime(0)
      const app = await createTestApp({ rateLimit })
      const attempt = await prepare(app, app.openBrowser())

      for (let index = 0; index < count; index++) {
        expect(await attempt()).not.toBe("rate_limited")
      }

      expect(await attempt()).toBe("rate_limited")
      advanceTime(quiet - 1000)
      expect(await attempt()).toBe("rate_limited")
      advanceTime(1000)

      for (let index = 0; index < count; index++) {
        expect(await attempt()).not.toBe("rate_limited")
      }

      expect(await attempt()).toBe("rate_limited")
    }
  )
})

describe.each(["database", "memory"] as const)("emails to a new address (%s)", (rateLimit) => {
  async function send(browser: Browser, address = emailAddress) {
    return (await browser.run("start_signup", { emailAddress: address })) === "ok"
  }

  async function countAllowed(browser: Browser, address?: string) {
    let count = 0

    while (count < 6 && (await send(browser, address))) {
      count++
    }

    return count
  }

  test("allows 5, then gives back 1 every 30 minutes", async () => {
    advanceTime(0)
    const browser = (await createTestApp({ rateLimit })).openBrowser()
    expect(await countAllowed(browser)).toBe(5)
    advanceTime(30 * minute - 1)
    expect(await countAllowed(browser)).toBe(0)
    advanceTime(1)
    expect(await countAllowed(browser)).toBe(1)
    advanceTime(75 * minute)
    expect(await countAllowed(browser)).toBe(2)
    advanceTime(15 * minute)
    expect(await countAllowed(browser)).toBe(1)
    advanceTime(150 * minute - 1)
    expect(await countAllowed(browser)).toBe(4)
    advanceTime(1)
    expect(await countAllowed(browser)).toBe(1)
    advanceTime(day)
    expect(await countAllowed(browser)).toBe(5)
  })

  test("a refused one doesn't make the wait longer", async () => {
    advanceTime(0)
    const browser = (await createTestApp({ rateLimit })).openBrowser()
    expect(await countAllowed(browser)).toBe(5)

    for (let passed = 1; passed < 30; passed++) {
      advanceTime(minute)
      expect(await send(browser)).toBe(false)
    }

    advanceTime(minute)
    expect(await countAllowed(browser)).toBe(1)
  })

  test("counts each address by itself, also when they arrive together", async () => {
    const browser = (await createTestApp({ rateLimit })).openBrowser()
    const results = await Promise.all(Array.from({ length: 12 }, () => send(browser)))
    expect(results.filter(Boolean)).toHaveLength(5)
    expect(await countAllowed(browser, "other@example.com")).toBe(5)
  })

  test("sign-up, a new email address and sending again share it", async () => {
    const newEmailAddress = "new@example.com"
    const app = await createTestApp({ rateLimit })
    const browser = app.openBrowser()
    await signUp(app, browser)
    const other = app.openBrowser()
    await expectOk(other.run("start_signup", { emailAddress: newEmailAddress }))
    await expectOk(other.run("send_signup_email_address_verification_code"))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("verify_email_address_update_user_password", { password }))
    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))
    const resend = "send_email_address_update_new_email_address_verification_code"
    await expectOk(browser.run(resend))
    await expectOk(browser.run(resend))
    expect(await browser.run(resend)).toBe("rate_limited")
    expect(await other.run("send_signup_email_address_verification_code")).toBe("rate_limited")
    expect(await send(app.openBrowser(), newEmailAddress)).toBe(false)
  })
})

test("after all 5 are back, the database waits 30 minutes from the next one", async () => {
  advanceTime(0)
  const database = new DatabaseRefillLimit(new DocumentDatabase(), "test", 5, 30 * minute)
  const memory = new Limit(1, 5, 30 * minute)
  const consume = async () => [await database.consume("a"), memory.consume("a")]
  await consume()
  advanceTime(40 * minute)

  for (let index = 0; index < 5; index++) {
    expect(await consume()).toEqual([true, true])
  }

  // His next one is 60 minutes after the first.
  advanceTime(20 * minute)
  expect(await consume()).toEqual([false, true])
  advanceTime(10 * minute)
  expect(await consume()).toEqual([true, false])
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
  // IPv4-mapped IPv6 addresses map to their canonical IPv4 address.
  ["::ffff:203.0.113.1", "203.0.113.1"],
  ["::FFFF:203.0.113.1", "203.0.113.1"],
  ["0:0:0:0:0:ffff:cb00:7101", "203.0.113.1"],
  ["fe80::1%eth0", "fe80::1%eth0"],
  ["203.0.113.1:8080", "203.0.113.1:8080"],
  ["not an address", "not an address"],
  ["", ""]
])("the IP address %j is counted as %j", (clientIPAddress, key) => {
  expect(getClientIPAddressRateLimitKey(clientIPAddress)).toBe(key)
})

test("a long time without attempts doesn't allow more", async () => {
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

test("a limit in memory keeps the latest time", () => {
  advanceTime(0)
  const limit = new MemoryLimit(1, 2, minute)
  expect(limit.consume("a")).toBe(true)
  advanceTime(-1)
  expect(limit.check("a")).toBe(true)
  expect(limit.consume("a")).toBe(true)
  advanceTime(minute)
  expect(limit.consume("a")).toBe(false)
  advanceTime(1)
  expect(limit.consume("a")).toBe(true)
})

test("the memory limit forgets the least recently used keys", () => {
  const limit = new MemoryLimit(2, 1, minute)
  expect(limit.consume("a")).toBe(true)
  expect(limit.consume("b")).toBe(true)
  expect(limit.consume("a")).toBe(false)
  expect(limit.consume("c")).toBe(true)
  expect(limit.consume("a")).toBe(false)
  expect(limit.consume("b")).toBe(true)
})

test("has these limits", () => {
  advanceTime(0)
  const send = async () => {}

  const server = createSharedServer({
    database: new DocumentDatabase(),
    rateLimit: "memory",
    emailAddress: {
      sendSignupEmailAddressVerificationCodeEmail: send,
      sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
      sendIdentityVerificationEmailCode: send
    },
    signinCode: { sendSigninEmailCode: send }
  })

  const limits = Object.entries(server).filter(([, value]) => value instanceof MemoryLimit)

  const found = limits.map(([name, limit]) => {
    let count = 0

    while (limit.consume("a")) {
      count++
    }

    const isQuiet = (milliseconds: number) => {
      const now = Date.now()
      advanceTime(milliseconds)
      const allowed = limit.check("a")
      vi.setSystemTime(now)
      return allowed
    }

    const quiet = [minute / 2, 5 * minute, 45 * minute, 60 * minute].find(isQuiet)!
    expect(isQuiet(quiet - 1)).toBe(false)
    return [name, count, quiet / minute]
  })

  const spacing = [
    "phoneMessageIntervalRateLimit",
    "userPhoneMessageIntervalRateLimit",
    "userTwoFactorPhoneMessageIntervalRateLimit"
  ]

  const strict = [
    "unverifiedPhoneNumberMessageRateLimit",
    "userTwoFactorCodeVerificationRateLimit",
    "userPhoneCodeVerificationAuthenticationRateLimit",
    "phoneNumberVerificationRateLimit",
    "userPasswordResetPhoneCodeVerificationRateLimit",
    "userTwoFactorRegistrationCodeVerificationRateLimit"
  ]

  const signinByIP = [
    "passkeySigninClientIPAddressRateLimit",
    "oauthSigninClientIPAddressRateLimit"
  ]

  expect(server.unverifiedEmailAddressEmailRateLimit).toBeInstanceOf(Limit)
  expect(found).toHaveLength(27)

  expect(found).toEqual(
    limits.map(([name]) =>
      spacing.includes(name)
        ? [name, 1, 0.5]
        : strict.includes(name)
          ? [name, 3, 60]
          : signinByIP.includes(name)
            ? [name, 20, 5]
            : name === "phoneMessageClientIPAddressRateLimit"
              ? [name, 6, 45]
              : [name, 5, 5]
    )
  )
})
