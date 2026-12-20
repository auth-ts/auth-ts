import { describe, it, vi } from "vitest"
import { openBrowser } from "./browser"

type Browser = Awaited<ReturnType<typeof openBrowser>>
type Step = (browser: Browser) => Promise<unknown>

async function held(action: string) {
  const { auth } = await import("../src/lib/auth")
  const handler = auth.handler
  let answered = () => {}
  let release = () => {}
  const arrived = new Promise<void>((resolve) => {
    answered = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(auth, "handler").mockImplementation(async (request) => {
    const sent: { action?: string } =
      request.method === "POST" ? JSON.parse(await request.clone().text()) : {}
    const response = await handler(request)
    if (sent.action === action) {
      answered()
      await gate
    }
    return response
  })

  return { arrived, release }
}

const verify = async ({ authClient, code }: Browser) => {
  await authClient.sendIdentityCode()
  await authClient.verifyIdentity({ code: code() })
}

const cases: Array<[string, string, Step, Step, Step]> = [
  [
    "cancelSignIn",
    "cancel_email_code_signin",
    ({ authClient }) =>
      authClient.sendSignInCode({ email: "ada@example.test" }),
    ({ authClient }) => authClient.cancelSignIn(),
    async ({ authClient, code }) => {
      await authClient.signInWithCode({ code: code() })
    }
  ],
  [
    "cancelIdentityVerification",
    "cancel_identity_verification",
    ({ authClient }) => authClient.startEmailUpdate(),
    ({ authClient }) => authClient.cancelIdentityVerification(),
    verify
  ],
  [
    "verifyIdentity",
    "verify_identity_verification_email_code",
    async (browser) => {
      await browser.authClient.startEmailUpdate()
      await browser.authClient.sendIdentityCode()
    },
    ({ authClient, code }) => authClient.verifyIdentity({ code: code() }),
    verify
  ]
]

describe.each([
  ["while its response is in flight", true],
  ["after its response arrives", false]
])("a newer flow started %s", (_, late) => {
  it.each(cases)(
    "survives %s ending the one before it",
    async (_, action, start, end, finish) => {
      const browser = await openBrowser()
      await browser.signUp("ada@example.test")
      await start(browser)
      const { arrived, release } = late
        ? await held(action)
        : { arrived: Promise.resolve(), release: () => {} }

      const ended = end(browser)
      await (late ? arrived : ended)
      await start(browser)
      release()
      await ended

      await finish(browser)
    }
  )
})
