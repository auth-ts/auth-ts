# @auth-ts/core

Sign-in, sessions and JWTs for any TypeScript app. No framework or database
dependencies, only `jose`, so it runs on Node 20+, Cloudflare Workers, Deno and
Bun.

Browser token management is the same package's `/client` entry, which carries
none of the issuer with it.

```bash
npm install @auth-ts/core
```

```ts
import { createAuth } from "@auth-ts/core"

export const auth = createAuth({
  database: authDatabase, // four functions against your own tables
  email: { sendCode: async ({ email, code }) => {} }
})
```

You get the same endpoints two ways, derived from one registry so they cannot
disagree: callable directly from your backend (`auth.getToken({ headers })`),
or over HTTP through one catch-all handler (`auth.handler`). Every operation is
a `POST /action` with `{ action, values }`, like `start_email_code_signin`.
Five `GET` routes remain: the provider callback, `jwks`, the OpenID
configuration, `openapi.json` and `reference`.

## Passkeys

Passkeys need a `passkeys` table: `id`, `userId`, `webauthnCredentialId`
(unique), `webauthnAuthenticatorId`, `cosePublicKey`, `name` and `createdAt`.
Every WebAuthn value is stored and sent as base64url text.

An app served from the server's own origin configures nothing else: the
expected origin is `baseURL` when set and the request's otherwise, and the RP
ID is its host. Set `baseURL` in production.

An app at another address is listed in `trustedOrigins`, and the RP ID is then
that app's host. To share passkeys across subdomains, set
`passkey.relyingPartyId` on the server and on the client. A native Android app
is listed as `android:apk-key-hash:<hash>` and needs `passkey.relyingPartyId`.

```ts
createAuth({
  trustedOrigins: ["https://app.example.com"],
  passkey: { relyingPartyId: "example.com" }
})
```

```ts
import { createAuthClient } from "@auth-ts/core/client"

const authClient = createAuthClient()

// Signed in, register a passkey. Identity is verified first.
await authClient.startPasskeyRegistration()
await authClient.sendIdentityCode()
await authClient.verifyIdentity({ code })
await authClient.setPasskeyWebauthnCredential({ userName: user.email })
await authClient.setPasskeyName({ passkeyName: "Laptop" })

// Signed out, sign in with it.
await authClient.signInWithPasskey()
```

A user with a passkey can pass any identity check with
`verifyIdentityWithPasskey()` instead of a code. Deleting one is
`startPasskeyDeletion`, an identity check, then `deletePasskey`.

In a browser the client calls `navigator.credentials` itself. A native app
passes `webauthn: { get, create }` to `createAuthClient`, wrapping its
platform's passkey API. Both MUST require user verification, `create` MUST
make a discoverable credential, and the assertion's origin MUST be the
server's origin or one in `trustedOrigins`. The adapter is handed the client's
`passkey.relyingPartyId` when one is set.

## Passwords

Passwords are off until `password` is set, and need `email`. A password is one
`identities` row with `provider` set to `password` and `providerUserId` set to
the user's id. Its hash and salt are in two nullable text columns,
`passwordHash` and `passwordSalt`. Core never returns them. No provider can be
named `password`.

```ts
createAuth({
  database: authDatabase,
  email: { sendCode: async ({ email, code, purpose }) => {} },
  password: true
})
```

```ts
const authClient = createAuthClient({ password: true })
```

Without `password: true` on the client, `signInWithCode()` returns a sign-in and
throws when the server asks for a password.

```ts
// Sign up: the code verifies the address.
await authClient.sendSignInCode({ email })
const result = await authClient.signInWithCode({ code })
if ("passwordRequired" in result) {
  // `username` is optional.
  await authClient.setSignupPassword({ password, username: "Ada" })
}

// Sign in.
await authClient.signInWithPassword({ email, password })

// Forgotten: `sendCode` is called with purpose "passwordReset".
await authClient.startPasswordReset({ email })
await authClient.verifyPasswordReset({ code })
await authClient.setPasswordResetNewPassword({ newPassword })

// Signed in, change it.
await authClient.startPasswordUpdate()
await authClient.verifyIdentityWithPassword({ password })
await authClient.setPasswordUpdateNewPassword({ newPassword })
```

A password is 10 to 100 printable ASCII characters with no space at either end,
and refused when the Pwned Passwords range API lists it. Only the first five
characters of its SHA-1 hash leave the server. When that API does not answer
within 5 seconds or answers an error, the password is accepted and a warning
is logged; pass `password.verifyPasswordStrength` to check another way.

Codes and passwords are hashed with scrypt at 4 MiB, which runs on the
Cloudflare Workers free plan. `hash: { algorithm: "argon2id" }` gives the
advised setting instead: Argon2id with 16 MiB, 3 passes and 1 thread. Node 24.7
and Bun 1.4.1 have it built in; on Node 22, Deno and Workers, pass
`hash.argon2id`, a function that computes it with a library. `passwordHash`
holds the algorithm and its parameters, like `scrypt$12$<hex>` or
`argon2id$m=16384,t=3,p=1$<hex>`, so each password is checked the way it was
hashed. After the algorithm changes or a parameter is raised, a password is
rehashed the next time it is entered correctly.

`signInWithPassword()` throws `user_not_found` for an address with no account and
`incorrect_password` for a wrong password. `startPasswordReset()` throws
`user_not_found` too.

### Usernames

With passwords on, an account may also have a username, set at sign-up or
changed later. It signs in with the password; it never receives a code, so the
account still has an email address or phone number. `username` is stored
lowercase and is unique; `displayUsername` keeps it as typed. A username is 3
to 31 letters, digits, `_` or `-`, and spaces around it are trimmed.

Sign-up takes it in `setSignupPassword`, as above.

```ts
await authClient.signInWithPassword({ username: "ada", password })

// Only the capitals: no identity check.
await authClient.updateUser({ displayUsername: "ADA" })

// Another username, or `null` to remove it.
await authClient.startUsernameUpdate()
await authClient.verifyIdentityWithPassword({ password })
await authClient.setNewUsername({ newUsername: "grace" })
```

A known address still signs in by emailed code, and an account with no password
gets its first one by a reset, or by an update verified by code or passkey.
`verifyIdentityWithPassword()` passes any identity check, as a code or a passkey
does. A reset signs out every device but the one that reset it. An update
leaves the account's other sessions signed in. Both end the account's other
resets, and so does an email address change.
`email.sendPasswordUpdatedNotification` tells the account when its password
changes.

Check your own four functions against the contract — point it at the database
you actually use, since each check cleans up after itself:

```ts
import { authDatabaseChecks } from "@auth-ts/core/testing"

for (const check of authDatabaseChecks) {
  it(check.name, () => check.run(authDatabase))
}
```

Rate limits are counted in memory by default. With
`rateLimit.storage: "database"` they are rows in a `rateLimits` table; run
`rateLimitDatabaseChecks`, from the same entry, against it too.

Expired rows are deleted as new ones are inserted, and full buckets counted in
memory are dropped once a day. With `cleanup: "manual"` both are left for
`auth.cleanup()`, which you call on your own schedule.

`createMemoryDatabase` is exported from the same entry, for testing the code above
`AuthDatabase` rather than `AuthDatabase` itself. It has the optional
`transaction`; `createMemoryDatabase({ transaction: false })` leaves it out.

Full documentation: [authts.dev](https://authts.dev)
