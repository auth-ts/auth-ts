import { describe, it, vi } from "vitest"
import { openBrowser } from "./browser"

type Browser = Awaited<ReturnType<typeof openBrowser>>
type Step = (browser: Browser) => Promise<unknown>

async function held(path: string) {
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
    const response = await handler(request)
    if (new URL(request.url).pathname.endsWith(path)) {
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
    "/sign-in/cancel",
    ({ authClient }) =>
      authClient.sendSignInCode({ emailAddress: "ada@example.test" }),
    ({ authClient }) => authClient.cancelSignIn(),
    async ({ authClient, code }) => {
      await authClient.signInWithCode({ code: code() })
    }
  ],
  [
    "cancelIdentityVerification",
    "/user/verify/cancel",
    ({ authClient }) => authClient.startEmailUpdate(),
    ({ authClient }) => authClient.cancelIdentityVerification(),
    verify
  ],
  [
    "verifyIdentity",
    "/user/verify",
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
    async (_, path, start, end, finish) => {
      const browser = await openBrowser()
      await browser.signUp("ada@example.test")
      await start(browser)
      const { arrived, release } = late
        ? await held(path)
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
