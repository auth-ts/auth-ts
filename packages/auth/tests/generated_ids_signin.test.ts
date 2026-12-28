import { describe } from "vitest"

// The same tests, with an integer from the database as the ID of everything.
process.env.AUTH_TEST_ID = "integer"

// It cleans up after every test, so it can't be a part of the first group.
await import("./helpers/app")

describe.each([
  "sign_in",
  "sign_up",
  "oauth_accounts",
  "oauth_automatic_linking",
  "oauth_identity_verification",
  "oauth_only",
  "oauth_signin",
  "passkey_only",
  "phone_number",
  "remembered_device",
  "two_factor",
  "username"
])("%s", async (file) => {
  await import(`./${file}.test.ts`)
})
