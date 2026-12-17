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
  email: { sendCode: async ({ emailAddress, code }) => {} }
})
```

You get the same endpoints three ways, derived from one registry so they cannot
disagree: callable directly from your backend (`auth.getToken({ headers })`),
as one catch-all handler (`auth.handler`), or as individual handlers
(`auth.handlers.sendSignInCode`).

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
await authClient.setPasskeyWebauthnCredential({ userName: user.emailAddress })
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

Check your own four functions against the contract — point it at the database
you actually use, since each check cleans up after itself:

```ts
import { authDatabaseChecks } from "@auth-ts/core/testing"

for (const check of authDatabaseChecks) {
  it(check.name, () => check.run(authDatabase))
}
```

`createMemoryDatabase` is exported from the same entry, for testing the code above
`AuthDatabase` rather than `AuthDatabase` itself.

Full documentation: [authts.dev](https://authts.dev)
