---
"@auth-ts/auth": minor
---

Add the `jwt` option, which creates JWTs that last 5 minutes, or your `expirationTime`, such as `15m`. It's off by default. `algorithm` is `HS256` with a secret by default, or `ES256`, `EdDSA` or `RS256` with a private key.

- `auth.validateRequestSessionJWT(request)` returns the session of the signed-in user. It reads the database at most once in that time for each browser, and keeps a JWT in an `HttpOnly` cookie in between. A session that is ended from elsewhere can pass for that long.
- `auth.createSessionJWT(session, { audience, claims })` takes the session from `validateRequestSessionToken` and returns a JWT with that session in it for another service, such as Supabase or the Neon Data API. Set `jwt.issuer` to your app's public address for these. `jwt.audience` is the default audience.
- `auth.validateSessionJWT(jwt, { audience })` checks one of those JWTs without a request or the database, and returns the session.
- The `jwt` option has the defaults for both. Each call can replace the `audience`, `issuer`, `algorithm` and `key`, and `createSessionJWT` also the `subject` and `expirationTime`.
- JWTs are signed and checked with [`jose`](https://github.com/panva/jose), a new dependency.
- With a private key, the public keys are at `/api/auth/jwks.json` and `/api/auth/.well-known/openid-configuration`. `auth.getJWKS()` returns them too, to serve them from somewhere else.

`enabled: false` turns it off again without changing your code: `validateRequestSessionJWT` then reads the database every time, and `key` can be left out.

There are no new tables or columns.
