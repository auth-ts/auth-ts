# Differences from Pilcrow's code

`@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless example apps. The actions, error codes, function names and order of checks are his. This file lists everything that is different on purpose.

Where his apps and his book disagree, we follow the book.

## Bugs fixed

| His apps                                                                                                              | Ours                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| A signed-in user could delete another user's passkey.                                                                 | Only your own passkeys can be deleted.                 |
| The passkey `crossOrigin` check looked for `cross_origin`, a key browsers never send.                                 | It looks for `crossOrigin`.                            |
| The length checks for passwords (10 to 100) and passkey names (1 to 50) used `&&` instead of `\|\|`, so never failed. | Both limits work.                                      |
| Password update actions returned `invalid_auth_session_token` for an invalid password update session.                 | They return `invalid_password_update_session_token`.   |
| A correct password reset code was logged as a wrong one.                                                              | It is logged as correct.                               |
| Logs of identity checks for adding a passkey left out the passkey registration's ID.                                  | They include it.                                       |
| `/update-email-address` pages redirected to `verify-user-password`, which doesn't exist.                              | They go to `verify-password`, in the example.          |
| The page that confirms deleting a passkey cleared the passkey registration cookie.                                    | It clears the passkey deletion cookie, in the example. |

## Changed to follow his book

|                              | His apps                                            | Ours                                                               |
| ---------------------------- | --------------------------------------------------- | ------------------------------------------------------------------ |
| Signed-in sessions           | Never expire on the server. The cookie lasts a day. | End after 7 days without use, and are extended at most once a day. |
| Sign-ups                     | Last 24 hours, including the email code.            | Last 1 hour.                                                       |
| Password reset               | Can be used again until it expires.                 | Can be used once.                                                  |
| Argon2id settings            | 16 MiB, 1 iteration, 3 threads                      | 16 MiB, 3 iterations, 1 thread                                     |
| Setting a password           | No limit of its own                                 | Rate-limited, because it also hashes a password.                   |
| Requests without a type      | Allowed without a `Content-Type`                    | Refused                                                            |
| Email domains                | Can contain underscores                             | Can't                                                              |
| After changing your password | Other devices stay signed in, and you aren't asked. | The example asks if you want to sign out of all devices.           |

The book doesn't give a number of days for sessions. 7 is our choice.

## Different from his apps and his book

- **Requests from native apps are allowed.** He refuses any request that doesn't say which site it came from. Native apps and games don't send that, so we allow a request with neither `Origin` nor `Sec-Fetch-Site`. Browsers always send one of them, so other websites are still refused.
- **Password hashing can run on the main thread.** His book says to move it off the main thread in JavaScript. Node versions with built-in Argon2 do that. Cloudflare Workers, Bun and older Node versions don't have it, so the hash runs in WebAssembly or JavaScript on the main thread.

## Cookies

- **The server sets the cookies, as `HttpOnly`.** In his apps, page scripts set them and send the tokens in the request body. Ours reads the tokens from the cookies, and they never reach the browser's JavaScript.
- **The sign-in cookie lasts 400 days,** the longest Chrome and Firefox allow. The session on the server still ends after 7 days without use. The cookie is sent again whenever the session is extended.
- **`setCookie`** lets `createAuth` do that during page loads.
- **`cookieDomain`** shares one sign-in between subdomains.

## Two apps in one library

- **Sign-in methods are options.** `password`, `passkey` and `emailCode` are off until you add them, and `enabled: false` turns one off for a while. `password` or `emailCode` has to be on. His apps each have a fixed set.
- **The flows are combined.** After verifying your email address you can add a passkey, set a password or skip both. You can confirm it's you with a passkey, an email code or your password.
- **The passwordless app's names win** where the two apps use different names or error codes for the same thing.
- **Emails are functions you pass in,** with his names. His apps have the text built in and send it with Amazon SES. His text is in our examples and README.
- **No pages.** His server also renders HTML and redirects. The library exposes the functions his pages call, such as `getUser`, and your app does the rest. If something unexpected fails, they log it and throw an error with a request ID.

## Go to TypeScript

- **Errors are thrown** instead of returned.
- **Several return values become an object:** `const { authSession, authSessionToken } = …`
- **`auth.validateRequest`** is his `validateRequestAuthSessionToken`, because apps call it on every signed-in page. The short name is from his Lucia v3 tutorial. Every other function keeps his name.
- **JSON keys are camelCase,** such as `authSessionToken` instead of `auth_session_token`. Action names, error codes and cookie names are unchanged.

## Endpoint

- **The endpoint is `POST /auth/action`.** His is `/action`. `basePath` changes the `/auth` part.
- **`trustedOrigins`** lets apps on other subdomains call one auth server.
- **`createAuthClient`** gives you a typed `sendAction`. It only sends the request, and takes `baseURL`, `basePath` and `fetch`.
- **Request IDs are always random.** His come from Railway's header when there is one.
- **`clientIPAddressHeader`** changes which header has the visitor's IP address. The default is his, `X-Real-IP`.

## Database

- **You choose the database.** His apps use SQLite. Ours takes Drizzle on SQLite or Postgres, or your own functions through `createAuthDatabase`.
- **Fixed lists of statements** replace his open transactions, because some databases, such as Cloudflare D1, don't have open ones.
- **You create the tables.** `npx @auth-ts/auth generate` writes them for the methods you use. His apps create them on startup, and delete everything when the tables change.
- **Table and column names are his.** `plural` and `camelCase` change them.

Two things are in our tables but not in his:

| Added                     | Why                                                         |
| ------------------------- | ----------------------------------------------------------- |
| `auth_session.expires_at` | Sessions expire.                                            |
| `rate_limit` table        | Attempts are counted in the database. See the next section. |

His `_database` table is left out. It only tracked when to delete and recreate the others.

## Rate limits

The limits use his numbers, but he counts attempts in memory. We count them in the database by default, because each running copy of a serverless app would keep its own count. `rateLimit` can also be `"memory"`, your own function or `false`. The limit per IP address is always counted in memory.

## Cleanup

Expired data is deleted by `auth.cleanDatabase()`, which your host runs every night. His apps have a timer that does it. His also deletes every account after 24 hours, because they are demos. Ours doesn't.
