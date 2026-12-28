import { describe } from "vitest"

// The same tests, with an integer from the database as the ID of everything.
process.env.AUTH_TEST_ID = "integer"

// It cleans up after every test, so it can't be a part of the first group.
await import("./helpers/app")

describe.each([
  "account_deletion",
  "account_switching",
  "application_action",
  "credential_removal",
  "email_address_update",
  "identity_verification",
  "password",
  "password_reset_code_verification",
  "pending_changes",
  "rate_limits",
  "remember_me",
  "session_deletion",
  "session_jwt",
  "stale_pages"
])("%s", async (file) => {
  await import(`./${file}.test.ts`)
})
