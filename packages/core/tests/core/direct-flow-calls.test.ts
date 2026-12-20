import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { required } from "../helpers/required"

const email = "ada@example.com"

describe("a flow called in-process", () => {
  it("returns no flow token without bearer transport, so the next step is refused", async () => {
    const { auth, sentCodes } = await createTestServer()

    const started = await auth.sendSignInCode({ email })
    expect(started).toEqual({})

    await expect(
      auth.signInWithCode({
        ...started,
        code: required(sentCodes.at(-1), "code").code
      })
    ).rejects.toMatchObject({
      errorCode: "invalid_email_code_signin_session_token",
      status: 401
    })
  })

  it("returns the flow token with bearer transport, and the next step accepts it", async () => {
    const { auth, db, sentCodes } = await createTestServer()
    const headers = new Headers({ "X-Auth-Transport": "bearer" })

    const { signInSessionToken } = await auth.sendSignInCode({
      email,
      headers
    })
    expect(signInSessionToken).toEqual(expect.any(String))

    const signedIn = await auth.signInWithCode({
      code: required(sentCodes.at(-1), "code").code,
      signInSessionToken,
      headers
    })

    expect(signedIn).toMatchObject({
      user: { email },
      token: expect.any(String),
      sessionToken: expect.any(String)
    })
    expect(db.sessions()).toHaveLength(1)
    expect(db.rows("verifications")).toEqual([])
  })

  it("accepts the token on a step that sends no transport header", async () => {
    const { auth, sentCodes } = await createTestServer()

    const { signInSessionToken } = await auth.sendSignInCode({
      email,
      headers: new Headers({ "X-Auth-Transport": "bearer" })
    })
    const signedIn = await auth.signInWithCode({
      code: required(sentCodes.at(-1), "code").code,
      signInSessionToken
    })

    expect(signedIn).toMatchObject({ user: { email } })
    expect(signedIn).not.toHaveProperty("sessionToken")
  })
})
