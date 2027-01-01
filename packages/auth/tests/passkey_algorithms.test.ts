import { resolve } from "node:path"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { build } from "tsdown"
import { describe, expect, test } from "vitest"
import type { PasskeyAlgorithm } from "../src/index"
import { getCOSEAlgorithmId } from "../src/webauthn/cose"
import {
  type Browser,
  copyBrowser,
  createTestApp,
  expectOk,
  registerAccountRecoveryPasskey,
  signInWithPasskey,
  signUp,
  type TestApp,
  verifyIdentityWithPasskey
} from "./helpers/app"
import { createPasskey, passkeyAlgorithms } from "./helpers/passkey"
import {
  registrations,
  startAccountRecovery,
  verifyAccountRecoveryPasskey
} from "./helpers/passkey_registrations"
import { createVectorChecks } from "./helpers/passkey_vectors"

const toParameters = (algorithms: readonly PasskeyAlgorithm[]) =>
  algorithms.map((algorithm) => ({
    type: "public-key",
    alg: getCOSEAlgorithmId(algorithm)
  }))

const createApp = (registrationAlgorithms?: readonly PasskeyAlgorithm[]) =>
  createTestApp({ allowPasskeyOnly: true, rateLimit: false, registrationAlgorithms })

// The same users and pending registrations, after a deploy with another list.
const redeploy = (app: TestApp, registrationAlgorithms?: readonly PasskeyAlgorithm[]) =>
  createTestApp({
    allowPasskeyOnly: true,
    rateLimit: false,
    registrationAlgorithms,
    createDatabase: async () => app.database
  })

// What a page gives to the browser, whichever registration the cookies are of.
async function getPrompt(app: TestApp, browser: Browser) {
  const page = browser.openPage()

  if (browser.cookies.has("__Host-signup_session_token")) {
    return (await app.auth.validateRequestSignupSessionToken(page)).signupSession
  }

  if (browser.cookies.has("__Host-account_recovery_session_token")) {
    return (await app.auth.validateRequestAccountRecoverySessionToken(page)).accountRecoverySession
  }

  return (await app.auth.validateRequestPasskeyRegistrationSessionToken(page))
    .passkeyRegistrationSession
}

test("the COSE IDs are the registered ones, in the order that new passkeys prefer", () => {
  expect(passkeyAlgorithms.map((name) => [name, getCOSEAlgorithmId(name)])).toEqual([
    ["ML-DSA-65", -49],
    ["ML-DSA-44", -48],
    ["ML-DSA-87", -50],
    ["ES384", -35],
    ["RS256", -257],
    ["ES256", -7]
  ])
})

describe("published vectors", () => {
  test("on Node.js", () => {
    const checks = createVectorChecks()
    expect(checks).toHaveLength(20)

    for (const { name, actual, expected } of checks) {
      expect([name, actual()]).toEqual([name, expected])
    }
  })

  // The compatibility settings of the examples.
  test("on Workers", async () => {
    const { bundles } = await build({
      config: false,
      cwd: resolve(import.meta.dirname, ".."),
      entry: resolve(import.meta.dirname, "helpers/passkey_vectors_worker.ts"),
      platform: "node",
      logLevel: "silent",
      dts: false,
      write: false,
      deps: { alwaysBundle: [/^@oslojs/] }
    })

    const miniflare = new Miniflare(
      convertV4MiniflareOptions({
        cf: false,
        compatibilityDate: "2026-12-16",
        compatibilityFlags: ["nodejs_compat"],
        host: "127.0.0.1",
        port: 0,
        modules: true,
        script: bundles[0]!.chunks.find((chunk) => chunk.type === "chunk")!.code
      })
    )

    try {
      const response = await miniflare.dispatchFetch("http://localhost/")
      const results = (await response.json()) as { actual: unknown; expected: unknown }[]
      expect(results).toHaveLength(20)
      expect(results.filter(({ actual, expected }) => actual !== expected)).toEqual([])
    } finally {
      await miniflare.dispose()
    }
  })
})

describe.each(passkeyAlgorithms)("%s", (algorithm) => {
  test.each(registrations)("registers and signs by %s", async (name, start) => {
    const app = await createApp()
    const { browser, createCredential, setCredential, complete } = await start(app)
    const passkey = createPasskey({ algorithm })
    await expectOk(setCredential(await createCredential(passkey)))

    if (name === "an account recovery") {
      await expectOk(verifyAccountRecoveryPasskey(app, browser, passkey))
    }

    await expectOk(complete())
    const visitor = app.openBrowser()
    await expectOk(signInWithPasskey(app, visitor, passkey))

    // The identity check of a signed-in user.
    await expectOk(visitor.run("start_recovery_code_generation"))
    await verifyIdentityWithPasskey(app, visitor, passkey)
    await expectOk(visitor.run("confirm_recovery_code_generation"))

    // Another passkey of the same kind has another key.
    const other = createPasskey({ algorithm })
    const { id, challenge } = await app.auth.createPasskeySigninAttempt(visitor.openPage())

    expect(
      await visitor.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...other.sign(challenge),
        webauthnCredentialId: passkey.credentialId
      })
    ).not.toBe("ok")
  })
})

test("the largest requests fit", async () => {
  const app = await createApp()
  const { handleRequest } = app.auth
  const sizes: number[] = []

  app.auth.handleRequest = async (input) => {
    sizes.push((await input.request.clone().arrayBuffer()).byteLength)
    return await handleRequest(input)
  }

  const passkey = createPasskey({ algorithm: "ML-DSA-87" })
  await signUp(app, app.openBrowser(), { passkey })
  expect(Math.max(...sizes)).toBeGreaterThan(2602 * (4 / 3))
  expect(Math.max(...sizes)).toBeLessThan(5 * 1024)

  sizes.length = 0
  await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))
  expect(Math.max(...sizes)).toBeGreaterThan(4627 * (4 / 3))
  // At most 16 KiB are read.
  expect(Math.max(...sizes)).toBeLessThan(8 * 1024)
})

describe("registrationAlgorithms", () => {
  test.each([
    ["nothing", undefined, passkeyAlgorithms],
    ["a list", ["ES256", "ML-DSA-44"], ["ES256", "ML-DSA-44"]],
    ["one algorithm", ["ML-DSA-65"], ["ML-DSA-65"]]
  ] as [string, PasskeyAlgorithm[] | undefined, PasskeyAlgorithm[]][])(
    "%s is offered in its order",
    async (_, registrationAlgorithms, offered) => {
      // Recoveries are below, because they need an older passkey.
      const app = await createApp(registrationAlgorithms)

      for (const [name, start] of registrations.slice(0, 2)) {
        const { browser } = await start(app)
        const { pubKeyCredParams, passkeyRegistrationChallenge } = await getPrompt(app, browser)
        expect([name, pubKeyCredParams]).toEqual([name, toParameters(offered)])
        expect(passkeyRegistrationChallenge).toHaveLength(32 + offered.length * 2)
        await app.database.query("DELETE FROM user")
        await app.database.query("DELETE FROM verification")
      }
    }
  )

  test.each([
    [[], "must be a list with at least one algorithm"],
    ["ES256", "must be a list with at least one algorithm"],
    [["EdDSA"], "can only have ML-DSA-65, ML-DSA-44, ML-DSA-87, ES384, RS256, ES256"],
    [["es256"], "can only have"],
    [[-7], "can only have"],
    [Array.from({ length: 1 }), "can only have"],
    [["ES256", "ES256"], "can't have the same algorithm twice"]
  ])("%j is refused when the app starts", async (registrationAlgorithms, message) => {
    await expect(createApp(registrationAlgorithms as PasskeyAlgorithm[])).rejects.toThrow(
      `passkey.registrationAlgorithms ${message}`
    )
  })

  test("changing the list afterwards changes nothing", async () => {
    const list: PasskeyAlgorithm[] = ["ES256"]
    const app = await createApp(list)
    list.push("RS256")
    const { browser } = await registrations[0]![1](app)
    expect((await getPrompt(app, browser)).pubKeyCredParams).toEqual(toParameters(["ES256"]))
  })
})

describe.each(registrations)("%s", (name, start) => {
  const recovery = name === "an account recovery"

  async function startWith(registrationAlgorithms?: readonly PasskeyAlgorithm[]) {
    const app = await createApp(registrationAlgorithms)
    return { app, registration: await start(app) }
  }

  // Sends it to the app with another list. The credential has the challenge of the attempt.
  async function setCredential(
    app: TestApp,
    browser: Browser,
    algorithm: PasskeyAlgorithm
  ): Promise<string> {
    const { passkeyRegistrationChallenge, webauthnUserHandle } = await getPrompt(app, browser)

    const credential = createPasskey({ algorithm }).createCredential(
      passkeyRegistrationChallenge!,
      { userHandle: webauthnUserHandle }
    )

    if (recovery) {
      return await browser.run("set_account_recovery_passkey_webauthn_credential", credential)
    }

    return browser.cookies.has("__Host-signup_session_token")
      ? await browser.run("set_signup_passkey_webauthn_credential", credential)
      : await browser.run("set_passkey_registration_passkey_webauthn_credential", credential)
  }

  const unavailable = recovery
    ? "invalid_account_recovery_session_token"
    : name === "a sign-up"
      ? "invalid_signup_session_token"
      : "invalid_passkey_registration_session_token"

  test("refuses a passkey that wasn't offered", async () => {
    // The passkey from before the recovery also has one of these.
    const { app, registration } = await startWith(["ES256", "ML-DSA-65"])
    const { browser } = registration

    for (const algorithm of ["ML-DSA-44", "ML-DSA-87", "ES384", "RS256"] as const) {
      expect(await setCredential(app, browser, algorithm)).toBe("invalid_or_unsupported_public_key")
    }

    expect(await setCredential(app, browser, "ML-DSA-65")).toBe("ok")
  })

  test("a longer list doesn't add to an attempt", async () => {
    const { app, registration } = await startWith(["ES256"])
    const newApp = await redeploy(app, ["ML-DSA-65", "ES256"])
    const browser = copyBrowser(newApp, registration.browser)

    expect((await getPrompt(newApp, browser)).pubKeyCredParams).toEqual(toParameters(["ES256"]))

    expect(await setCredential(newApp, browser, "ML-DSA-65")).toBe(
      "invalid_or_unsupported_public_key"
    )

    expect(await setCredential(newApp, browser, "ES256")).toBe("ok")
  })

  test("a shorter list applies to an attempt at once", async () => {
    const { app, registration } = await startWith()
    const newApp = await redeploy(app, ["ES384", "ML-DSA-44"])
    const browser = copyBrowser(newApp, registration.browser)

    expect((await getPrompt(newApp, browser)).pubKeyCredParams).toEqual(
      toParameters(["ML-DSA-44", "ES384"])
    )

    expect(await setCredential(newApp, browser, "ES256")).toBe("invalid_or_unsupported_public_key")
    expect(await setCredential(newApp, browser, "ES384")).toBe("ok")
  })

  test("an attempt that has nothing left to offer has to start again", async () => {
    const { app, registration } = await startWith(["ES256"])
    const credential = await registration.createCredential(createPasskey())
    const newApp = await redeploy(app, ["ML-DSA-65"])
    const browser = copyBrowser(newApp, registration.browser)
    await expect(getPrompt(newApp, browser)).rejects.toThrow()

    const result = recovery
      ? browser.run("set_account_recovery_passkey_webauthn_credential", credential)
      : name === "a sign-up"
        ? browser.run("set_signup_passkey_webauthn_credential", credential)
        : browser.run("set_passkey_registration_passkey_webauthn_credential", credential)

    expect(await result).toBe(unavailable)
  })

  test("a pending passkey that isn't allowed any more isn't saved", async () => {
    const { app, registration } = await startWith()
    const passkey = createPasskey()
    await expectOk(registration.setCredential(await registration.createCredential(passkey)))

    if (recovery) {
      await expectOk(verifyAccountRecoveryPasskey(app, registration.browser, passkey))
    }

    const newApp = await redeploy(app, ["ML-DSA-65"])
    const browser = copyBrowser(newApp, registration.browser)

    const result = recovery
      ? browser.run("set_account_recovery_passkey_name", { passkeyName: "New" })
      : name === "a sign-up"
        ? browser.run("set_signup_passkey_name", { passkeyName: "New" })
        : browser.run("set_passkey_registration_passkey_name", { passkeyName: "New" })

    expect(await result).toBe(unavailable)

    expect(await signInWithPasskey(newApp, newApp.openBrowser(), passkey)).toBe("passkey_not_found")

    // The app from before the change can still finish it.
    await expectOk(registration.complete())
  })
})

test("a recovery offers the same list again after each passkey", async () => {
  const app = await createApp(["ES256", "ML-DSA-65"])
  const { browser } = await startAccountRecovery(app)
  const before = await getPrompt(app, browser)

  await expectOk(
    browser.run(
      "set_account_recovery_passkey_webauthn_credential",
      createPasskey().createCredential(before.passkeyRegistrationChallenge!)
    )
  )

  const after = await getPrompt(app, browser)
  expect(after.passkeyRegistrationChallenge).not.toEqual(before.passkeyRegistrationChallenge)
  expect(after.pubKeyCredParams).toEqual(toParameters(["ES256", "ML-DSA-65"]))

  const passkey = createPasskey({ algorithm: "ML-DSA-65" })
  await registerAccountRecoveryPasskey(app, browser, passkey)

  const verified = await getPrompt(app, browser)
  expect(verified.passkeyRegistrationChallenge).toBeNull()
  expect(verified.pubKeyCredParams).toBeNull()
  await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "New" }))
  await expectOk(signInWithPasskey(app, app.openBrowser(), passkey))
})

test("passkeys from before a shorter list keep working", async () => {
  const before = await createApp()
  const passkey = createPasskey()
  await signUp(before, before.openBrowser(), { passkey })

  const app = await redeploy(before, ["ML-DSA-65"])
  const browser = app.openBrowser()
  await expectOk(signInWithPasskey(app, browser, passkey))
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithPasskey(app, browser, passkey)
  const prompt = await getPrompt(app, browser)
  expect(prompt.pubKeyCredParams).toEqual(toParameters(["ML-DSA-65"]))
})
