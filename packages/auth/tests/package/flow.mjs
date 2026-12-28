import assert from "node:assert/strict"
import { InvalidSessionTokenError } from "@auth-ts/auth"
import { AuthRequestError, createAuthClient } from "@auth-ts/auth/client"
import { migrate } from "drizzle-orm/pglite/migrator"
import { auth, codes, db } from "./auth.ts"

const url = "https://example.com"
const emailAddress = "user@example.com"
const password = "correct horse battery"
const cookies = new Map()

// The leaked password check, without the network.
globalThis.fetch = async () => new Response("")

function openPage() {
  const cookie = Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ")
  return new Request(url, { headers: { cookie } })
}

const client = createAuthClient({
  baseURL: url,
  async fetch(input, init) {
    const request = new Request(input, init)
    request.headers.set("Sec-Fetch-Site", "same-origin")
    request.headers.set("Cookie", openPage().headers.get("cookie"))
    const response = await auth.handleRequest({ request })

    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)

      if (cookie.includes("Max-Age=0;")) {
        cookies.delete(name)
      } else {
        cookies.set(name, value)
      }
    }

    return response
  }
})

async function run(action, values) {
  const result = await client.sendAction(action, values)
  return result.ok ? "ok" : result.errorCode
}

// The values it returns have the ID that the next steps need.
async function start(action, values) {
  const result = await client.sendAction(action, values)
  assert(result.ok)
  return result.values
}

// Passkeys are off, so the server refuses this.
await assert.rejects(client.sendAction("start_passkey_signin"), (error) => {
  assert(error instanceof AuthRequestError && error instanceof Error)
  assert.equal(error.name, "AuthRequestError")
  assert.equal(error.message, "Unexpected response status code 400")
  assert.equal(error.status, 400)
  return true
})

async function getSignedInUser() {
  const { session } = await auth.validateRequestSessionToken(openPage())
  return await auth.getUser(session.userId)
}

await migrate(db, { migrationsFolder: "drizzle" })

const { signupSessionId } = await start("start_signup", { emailAddress })

assert.equal(
  await run("verify_signup_email_address_verification_code", {
    signupSessionId,
    verificationCode: codes.at(-1)
  }),
  "ok"
)

assert.equal(await run("set_signup_password", { signupSessionId, password }), "ok")
const user = await getSignedInUser()
assert.equal(user.emailAddress, emailAddress)

assert.equal(await run("sign_out"), "ok")
await assert.rejects(getSignedInUser(), InvalidSessionTokenError)

assert.equal(
  await run("sign_in", { emailAddress, password: "wrong password" }),
  "incorrect_password"
)

await assert.rejects(getSignedInUser(), InvalidSessionTokenError)

assert.equal(await run("sign_in", { emailAddress, password }), "ok")
assert.equal((await getSignedInUser()).id, user.id)
assert.equal(await run("sign_out"), "ok")

const replaced = await start("start_email_code_signin", { emailAddress })
const { emailCodeSigninSessionId } = await start("start_email_code_signin", { emailAddress })
const emailCode = codes.at(-1)

assert.equal(
  await run("verify_email_code_signin_email_code", { ...replaced, emailCode }),
  "conflict"
)

assert.equal(
  await run("verify_email_code_signin_email_code", { emailCodeSigninSessionId, emailCode }),
  "ok"
)

assert.equal((await getSignedInUser()).id, user.id)

await db.$client.close()
console.log(`Signed up, signed out and signed in on Node ${process.version}.`)
