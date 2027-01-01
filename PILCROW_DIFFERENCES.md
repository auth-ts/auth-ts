# Differences from Pilcrow's code

`@auth-ts/auth` is a port of [Pilcrow's](https://auth.pilcrowonpaper.com) basic and passwordless example apps. For everything those apps do, the actions, error codes, function names and order of checks are his, except that [`auth_session` is `session`](#auth_session-is-session) and [one action is called `complete_code_signup`](#complete_code_signup). All our other actions are additions in his style. [`pilcrow_actions.test.ts`](packages/auth/tests/pilcrow_actions.test.ts) lists which are his and which are ours, and fails if an action is in neither. This file lists everything that is different on purpose, and where it comes from:

- **His apps** are the two current ones, written in Go: [basic](https://github.com/pilcrowonpaper/basic-example.auth.pilcrowonpaper.com) and [passwordless](https://github.com/pilcrowonpaper/passwordless-example.auth.pilcrowonpaper.com).
- **His book** is [auth.pilcrowonpaper.com](https://auth.pilcrowonpaper.com).
- **His older work** is Lucia v3 and its example apps, and Arctic.
- **Standards** such as RFCs are linked where we follow one.
- **Ours** is everything else.

Where his apps and his book disagree, we follow the book.

## `auth_session` is `session`

His apps call a signed-in session an `auth_session`. Ours call it a `session` everywhere, because that's the name of our table. Lucia v3 and its examples use `session` too.

| His                                | Ours                          |
| ---------------------------------- | ----------------------------- |
| `auth_session` table               | `session`                     |
| `auth_session_token` cookie        | `session_token`               |
| `invalid_auth_session_token` error | `invalid_session_token`       |
| `validateRequestAuthSessionToken`  | `validateRequestSessionToken` |
| `deleteUserAuthSessions`           | `deleteUserSessions`          |
| `AuthSession`, `authSession`       | `Session`, `session`          |

The other functions, types, log events and files follow the same rule. The sessions of unfinished tasks keep his names, such as `signup_session_token`. The names in the rest of this file are ours, unless it says otherwise.

## `complete_code_signup`

His passwordless app calls this action `complete_signup_without_passkey_registration`. There, a passkey is the only other way to finish a sign-up. Ours also has passwords, and many apps never turn on passkeys, so the name says what the action needs: [`signinCode`](#phone-numbers) for the email address or phone number that was verified.

Only the action and its handler, `completeCodeSignupAction`, have a new name. The checks, error codes and cookies are the same. The `signup_completed_without_passkey_registration` event keeps his name, and so does the function `completeSignupWithoutPasskeyRegistration`, which passwords use too. His name for the action is refused, as any unknown one is.

## Bugs fixed

| His apps                                                                                                                      | Ours                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| A signed-in user could delete another user's passkey.                                                                         | Only your own passkeys can be deleted.                                       |
| The passkey `crossOrigin` check looked for `cross_origin`, a key browsers never send.                                         | It looks for `crossOrigin`.                                                  |
| The length checks for passwords (10 to 100) and passkey names (1 to 50) used `&&` instead of `\|\|`, so never failed.         | Both limits work.                                                            |
| Password update actions returned `invalid_auth_session_token` for an invalid password update session.                         | They return `invalid_password_update_session_token`.                         |
| A correct password reset code was logged as a wrong one.                                                                      | It is logged as correct.                                                     |
| Logs of identity checks for adding a passkey left out the passkey registration's ID.                                          | They include it.                                                             |
| `/update-email-address` pages redirected to `verify-user-password`, which doesn't exist.                                      | They go to `verify-password`, in the example.                                |
| The page that confirms deleting a passkey cleared the passkey registration cookie.                                            | It clears the passkey deletion cookie, in the example.                       |
| An invalid account deletion session returned `invalid_auth_session_token`, and the page then signed you out.                  | It returns `invalid_account_deletion_session_token`, and you stay signed in. |
| An empty password or passkey name crashed the whole server.                                                                   | It is refused.                                                               |
| The basic app's nightly cleanup always failed, because it used the wrong name for the sign-up table.                          | It works.                                                                    |
| Two requests creating the same thing at once returned `unexpected_error`, because the check for `conflict` could never match. | The second gets `conflict`.                                                  |
| Several cancel actions were logged as the start action. Some errors were logged under the wrong action too.                   | They are logged under their own name.                                        |
| The log for starting a passkey registration had two session IDs swapped.                                                      | They are in the right place.                                                 |
| When updating your email address or password, a right password was logged as verified even if saving that failed.             | It is logged once it is saved, as when deleting an account.                  |
| A right password reset code was logged as verified even if saving that failed.                                                | It is logged once it is saved.                                               |
| Checking an email code for someone else's identity check showed whether that user still had an email address.                 | It returns `session_mismatch`, whether or not they have one.                 |
| `/update-email-address/verify-new-email-address` redirected to `/update-email-address`, which doesn't exist.                  | It goes to `set-new-email-address`, in the example.                          |
| Seven page scripts called a function that doesn't exist when your session had expired, so nothing happened.                   | You are sent to sign in, in the example.                                     |
| The passkey button broke once the sign-in page had been open for 50 minutes.                                                  | It works, in the example.                                                    |
| Cancelling an expired email address update signed you out.                                                                    | You stay signed in, in the example.                                          |
| If a notice such as "new sign-in" couldn't be sent, the action returned `unexpected_error` even though it had worked.         | The failure is logged and the action succeeds.                               |
| If the code for a new email address couldn't be sent, trying again always failed.                                             | Trying again takes you to the page that can resend it, in the example.       |
| A button on the email address update page stayed disabled when the address was already used.                                  | You can try again, in the example.                                           |

## Changed to follow his book

|                              | His apps                                            | Ours                                                                                                                                       |
| ---------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Signed-in sessions           | Never expire on the server. The cookie lasts a day. | End after 7 days without use, and are extended at most once an hour.                                                                       |
| Sign-ups                     | Last 24 hours, including the email code.            | Last 1 hour.                                                                                                                               |
| Password reset               | Can be used again until it expires.                 | Can be used once.                                                                                                                          |
| Argon2id settings            | 16 MiB, 1 iteration, 3 threads                      | 16 MiB, 3 iterations, 1 thread                                                                                                             |
| Setting a password           | No limit of its own                                 | Rate-limited, because it also hashes a password.                                                                                           |
| Registering a passkey        | Fixed zero-byte challenge; ignores `clientDataJSON` | Server challenge with 32 random bytes, validated via `webauthnClientDataJSON` (`type`, `origin`, `challenge`, `crossOrigin`, `topOrigin`). |
| Requests without a type      | Allowed without a `Content-Type`                    | Refused                                                                                                                                    |
| Email domains                | Can contain underscores                             | Can't                                                                                                                                      |
| After changing your password | Other devices stay signed in, and you aren't asked. | The example asks if you want to sign out of all devices.                                                                                   |

The book doesn't give a number of days for sessions. 7 is our choice. It suggests extending them hourly or daily. You can change both with `session: { expiresIn, updateAge }`, which are ours, and add an optional absolute lifetime cap with `session: { maxAge }` (whole seconds `2..3153600000`, `>= session.expiresIn`, unlimited by default). Better Auth uses the same first two names. [Lucia v3](https://v3.lucia-auth.com/basics/sessions) had one option, `sessionExpiresIn`, and extended a session once half of it had passed. We only do that for sessions under 2 hours, unless you set `updateAge`.

## Different from his book

- **Password hashing can run on the main thread.** His book says to move it off the main thread in JavaScript. Node versions with built-in Argon2 do that. Cloudflare Workers, Bun and older Node versions don't have it, so the hash runs in WebAssembly or JavaScript on the main thread.
- **Resetting a password takes one code** if the account has no two-step verification, by email as in his basic app, or by text. His book says to generally ask for a second factor too. Accounts with two-step verification need both, [with one exception](#two-step-verification).
- **Passwords allow printable Unicode** instead of only printable ASCII (10–100 UTF-16 code units, no leading or trailing space, rejecting ASCII/C1 control characters `< 0x20`, `0x7f..0x9f` and lone surrogates `0xd800..0xdfff`).
- **`password.validate`** is an optional callback (`{ password, emailAddress, phoneNumber, username, request } => boolean | Promise<boolean>`) for context-specific weak-password checks alongside Have I Been Pwned. Returning `false` returns `weak_password`; throwing logs `action_internal_error` and returns `unexpected_error`.
- **Outbound `fetch()` calls refuse redirects.** Requests to `api.pwnedpasswords.com` and OAuth token endpoints pass `redirect: "manual"`, so redirects are never followed, and their status code is refused. Cloudflare Workers don't support `"error"` by default.

## Passkey checks

These are ours, in addition to his. They follow [WebAuthn](https://www.w3.org/TR/webauthn-3/) and a security review of passkey servers.

- **New passkeys prefer post-quantum algorithms.** His apps accept Ed25519, ES256 and RS256. Ours have ML-DSA, ES384, RS256 and ES256, and `passkey.registrationAlgorithms` chooses which ones are offered and in which order. The server returns them as `pubKeyCredParams`. His pages have their own list.
- **A registration only accepts what it offered.** The IDs of the algorithms are at the end of its challenge, after 32 random bytes. So an app with a longer list can't add one to a registration that already started, and a shorter list applies right away.
- **A key belongs to one passkey.** The browser doesn't sign the credential ID, so someone could register the public key of another account under a new ID. The key has a unique index of its own, and registering it again returns `webauthn_credential_id_already_used`.
- **A passkey sign-in belongs to the browser that started it.** With only the attempt's ID, someone could sign their own attempt and make another browser finish it, which signs it in to their account. So there is also a secret, in an `HttpOnly` cookie for each attempt. The hash is in `verification.secret_hash`. Several tabs can each have one, and a browser keeps the 10 newest. The time each one started is in its cookie, because browsers can send cookies in any order. Attempts that start at the same moment can go over 10 until the next one starts.
- **`topOrigin` is refused,** also when `crossOrigin` is `false` or missing. It's only there when another site has the page in a frame.
- **The signature counter is saved and has to go up,** in `passkey.sign_count`. If it doesn't, the action returns `invalid_webauthn_authenticator_data`. There may be a copy of the passkey, but its authenticator can also have a bug, or an older request can arrive later. The server can't tell, so it refuses all of them. The database compares it again when it's saved, so two requests can't both use the same one. Passkeys that always send 0 are fine, and nothing is saved for those.
- **Whether a passkey can be synced can't change.** It's in `passkey.backup_eligible`. Whether it's backed up right now can change.
- **The user handle is required to sign in.** Identity checks and account recovery accept a signature without one, because security keys can leave it out there. If it's there, it has to be the user's.
- **Client data that isn't right returns `invalid_webauthn_client_data_json`** in every action.

## Verification codes

His apps store the code for a sign-up or a new email address as it is, and send the same one again. His book [allows that](https://auth.pilcrowonpaper.com/email-address-verification-codes), but says to use a longer code and hash it if people gain something from verifying a particular address. A library can't know what your app gives them, so ours are hashed.

- **They're hashed like his sign-in codes,** with Argon2id and a new salt for every code. The same goes for the codes for phone numbers. No code is stored in plain text.
- **They keep his eight digits,** and six by text.
- **Sending one again makes a new code,** because the last one can't be read back. The last one stops working right away, even if the new one can't be delivered. The operation doesn't get more time, and the attempts aren't reset.
- **A code that is replaced while it's being checked is refused.** Sign-ups return `incorrect_verification_code`, and new email addresses and phone numbers return `conflict`.
- **The functions that read a session** leave out codes, hashes and salts. The examples keep track of the code entry page in the URL.

## Cookies

- **The server sets the cookies, as `HttpOnly`.** In his apps, page scripts set them and send the tokens in the request body. Ours reads the tokens from the cookies, and they never reach the browser's JavaScript.
- **The sign-in cookie lasts 400 days,** the longest Chrome and Firefox allow. The session on the server still ends after 7 days without use, or your `expiresIn`. The cookie is sent again whenever the session is extended, unless it came from `rememberMe: false`.
- **`setCookie`** lets `createAuth` do that during page loads.
- **[`rememberMe: false`](#remember-me)** sends session cookies, without a lifetime.
- **`cookies.domain`** shares one sign-in between subdomains.
- **Every step after the first takes the ID of what the page shows,** such as `signupSessionId`. The tabs of a browser share the cookie, so a form can be older than the session in it. If the ID in the cookie is another one, the action returns `conflict` before it reads or changes anything, counts an attempt or clears the cookie. His flows act on whichever one is in the cookie. The ID is only compared. The token still has to be valid, and is checked as before.
- **Starting something returns that ID.** A change also returns the one of its identity check, and `two_factor_required` the one of the second step. His actions return the tokens.
- **`conflict` comes before `invalid_session_token`** and the other errors for sessions, because the ID is compared first. Only [another active account](#account-switching) is noticed before that. A request without a usable cookie gets his errors.
- **Ending something only clears the cookies that belong to it.** Cancelling an identity check keeps the cookie of a newer change, cancelling the second step of a password reset keeps the one of a newer reset, and verifying a change with the password keeps the identity check of another change.
- **Cookie names start with `__Host-` on HTTPS,** or with `__Secure-` when `cookies.domain` is set. His have no prefix. `cookies.prefix` adds your own after that, such as `__Host-myapp.session_token`, so several apps can share a host.

## Two apps in one library

- **Sign-in methods are options.** `password`, `passkey`, `signinCode` and `oauth` are off until you add them, and `enabled: false` turns one off for a while. At least one of `password`, `signinCode` and an OAuth provider has to be on. His apps each have a fixed set.
- **One sign-up covers both apps.** After verifying your email address or phone number you can add a passkey or set a password. You can skip both only if you can get a sign-in code at that address or number.
- **You can confirm it's you** with a passkey, a code by email or text, or a connected account. Your password also works for changing or removing your email address, phone number and username, removing your password, signing out a device, [your app's own actions](#application-actions) and deleting your account. Accounts with [two-step verification](#two-step-verification) need both steps or a passkey. [Removing a password](#managing-sign-in-methods) always needs the current password and any second step.
- **The passwordless app's names win** where the two apps use different names or error codes for the same thing.
- **Emails are functions you pass in.** His apps have the text built in and send it with Amazon SES. His text is in our examples and docs. The notices, such as "new sign-in", have his names and are optional. His apps always send them. They are grouped under `emailAddress`, `password` and `passkey`, and the ones for OAuth are under `emailAddress`.
- **All codes for email addresses go through one `emailAddress.sendCode`.** His apps have a function for each, such as `sendSigninEmailCode`. Those are still in `emails.ts` with his names, and each action calls the same one as his. Ours only pass the address, the code, a `purpose` such as `signin` and the request to your app. Its body has already been read, but its cookies are there. `phoneNumber.sendCode` does the same for texts.
- **Accounts can have no password.** Signing in to one with a password returns `incorrect_password`, because he has no error code for it. "Forgot password" adds one, and so does [setting one while signed in](#managing-sign-in-methods).
- **A password-only app can cancel at any time.** `cancel_email_address_update` and `cancel_account_deletion` work before you enter your password, as in his basic app. So do `cancel_phone_number_update` and `cancel_session_deletion`. With passkeys, sign-in codes or OAuth, they return `identity_not_verified` until you confirm it's you. You can cancel the identity check instead, as in his passwordless app.
- **No pages.** His server also renders HTML and redirects. The library exposes the functions his pages call, such as `validateRequestSessionToken` and `getUser`, and your app does the rest. If something unexpected fails, they log it and throw an error with a request ID.

## OAuth

His two apps don't have OAuth, so everything here is an addition. Without the `oauth` option, no OAuth actions, tables or columns exist.

These come from his [Arctic](https://arcticjs.dev) example code:

- The authorization request, the code exchange and the token refresh, with standard web APIs and no OAuth package.
- State and PKCE are 32 random bytes. They last 10 minutes when signing in. When connecting an account, they last as long as that flow, which is an hour.
- Client secrets are sent in the body or with HTTP basic authentication. For basic authentication, his example joins the client ID and secret as they are. We form-encode each one first, as [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749.html#section-2.3.1) says.

These are ours, in the style of his apps:

- **New actions:** `start_oauth_signin`, `cancel_oauth_signin`, `issue_identity_verification_oauth_authorization_url`, and the ones to connect and disconnect an account. They have his kind of names, checks, error codes and log events.
- **Connecting and disconnecting need his identity check,** as adding and deleting a passkey do. The new verifying actions are `oauth_account_connection` and `oauth_account_disconnection`. Connecting can take up to an hour in all, like his other flows.
- **`GET /api/auth/callback/:provider`** is the only endpoint that redirects, because the provider sends the browser there. The URLs it redirects to come from the start action, and have to be on your site or in `trustedOrigins`. `redirectURL` and `errorURL` can each be left out, and are then `/` on the site that started. The callback rejects duplicate `state`, `code` and `error` query parameters (HTTP parameter pollution protection).
- **Token endpoint and `OAuthUser` hardening.** Token exchange and refresh requests set `redirect: "manual"`, enforce bounds on `expires_in` from provider token responses, and validate `OAuthUser` fields returned by `getUser` before saving.
- **State and PKCE are always both used.** His examples use one or the other. They are kept in the database, and a cookie holds a session token as in his other flows. His examples keep them in cookies.
- **Connected accounts are found by the provider's user ID.** A new email address at the provider doesn't change the one in your app.
- **On the first sign-in with a provider account,** we look up its email address if it passes the same checks as at sign-up. If it matches an existing account, we connect the two when the provider has verified the address and refuse the sign-in when it hasn't. `automaticLinking: false` in a provider's settings refuses both. You can then only connect it yourself, after an identity check.
- **Users can have no email address.** A new account only gets an address if it passes those checks and the provider has verified it. `user.email_address` is empty otherwise, where his is always set. It's still unique. The user can add one later with his email address update if you've set `emailAddress`.
- **`emailAddress` can be left out.** His email actions are then refused, and if you leave out `phoneNumber` too, OAuth is the only way to sign up and the columns for codes aren't created.
- **A connected account can confirm it's you.** Any account you've connected from that provider works. It uses his identity verification session, and the state lasts 10 minutes. The provider may not ask you to sign in again.
- **The last way to sign in can't be removed.** Removing something returns `last_signin_method` if nothing else is left. See [Managing sign-in methods](#managing-sign-in-methods). His app doesn't need this, because everyone has an email address. It's checked when it's removed, so two removals at once can't both succeed.
- **Several accounts from one provider** can be connected to one user. `label` tells them apart.
- **Provider tokens are stored,** encrypted with AES-256-GCM bound to the provider, the provider user ID and whether it's the access or refresh token, as authenticated data. The key is made from the provider's `tokenEncryptionKey` (which can be a list for key rotation) or, if omitted, its client secret. Refreshing a token or signing in again without a replacement refresh token re-encrypts the retained refresh token under the current primary key when the stored value hasn't changed concurrently. `getOAuthAccessToken` returns one and refreshes it when needed. Only one request at a time can refresh an account's token, because some providers cancel every token when a refresh token is used twice. That request sets `refresh_lock_expires_at`, and the others wait for its tokens. If its server stops, another request can take over after 30 seconds.
- **`getOAuthUser` asks the provider for the user's current info** with your `getUser`, and updates the stored label.
- **Users have a `name` and a `picture`,** even without the `oauth` option. Both can be empty. They're filled in from the provider when they're empty, and never replaced. The names are the ones in his [Google example app](https://github.com/lucia-auth/example-nextjs-google-oauth) and in [OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html#StandardClaims).

| Added                                    | What it's for                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| `oauth_account` table                    | The connected accounts and their tokens.                                           |
| `verification.state`, `code_verifier`    | What the provider has to send back, and the PKCE secret. Named after the protocol. |
| `verification.redirect_url`, `error_url` | Where to go afterwards.                                                            |

An unfinished sign-in, a connection, a disconnection and an identity check with a provider are each [their own operation](#one-table-for-temporary-records).

## Phone numbers

His two apps only have email addresses, so everything here is an addition. Without the `phoneNumber` option, no phone actions, tables or columns exist.

- **Each action is a copy** of one of his for email addresses, such as `start_phone_code_signin` and `start_phone_number_update`. The error codes, log events, order of checks and page functions are copies too. The new verifying action is `phone_number_update`.
- **`start_signup`, `sign_in` and `start_password_reset` take a `phoneNumber`** in place of the `emailAddress`. Each takes just one identifier. The last two also take a [username](#usernames).
- **You can set `emailAddress`, `phoneNumber` or both.** An account can have either one or both. Neither can be shared between accounts, and accounts are never merged.
- **`signinCode` and `password.reset` work by email, text or both.** They use everything your app has, or only what you choose, and `password.reset` can be off. An action without its contact is refused. You can't sign up with a phone number or email address that you couldn't sign in with later.
- **Texted codes are six digits and last 10 minutes.** The sign-up, password reset or change they belong to still lasts an hour. An expired code returns the same error code as a wrong one. Email codes are unchanged.
- **Phone numbers are a plus sign and 7 to 15 digits,** such as `+14155550123`. The first digit can't be zero. Anything else returns `invalid_phone_number`.
- **A phone number counts as a way to sign in,** as an email address does, if it can get a sign-in code or password reset, or if the user already has a password.
- **Changing a phone number ends the codes sent to the old one,** as his email address update does. Neither one ends the other's sign-in and reset codes.
- **No notices by text.** His notices are still only sent by email.

`user` gets a `phone_number` column next to `email_address`. Signing in with a texted code and changing a phone number are copies of his operations for email addresses. A texted code is stored apart from an emailed one, so neither replaces the other.

## Restricting sign-up

Anyone can sign up in his apps, and his book has nothing about it. `allowSignup` is an addition. Without it, nothing changes.

- **It's `true`, `false` or your own function,** which gets the email address, phone number, or provider and provider user ID, and the request. The library has no invitations, waitlist or list of domains.
- **It's checked** right after the format of the email address or phone number when signing up starts, before a code is sent again, and as the last check before the account is created. His own checks keep their order. With OAuth, it's checked after looking for an account to sign in to or connect to.
- **`signup_not_allowed` is the only new error code.** If your function throws, it's logged and you get `unexpected_error`. The sign-up can still be cancelled.
- **Refused attempts to set a password still count towards that limit,** because the limit comes first. When signing up starts or a code is sent again, a refusal doesn't count.
- **Existing accounts aren't affected.**

## Restricting sign-in

Everyone with an account can sign in to his apps, and his book has nothing about suspending one. `allowSignin` is an addition. Without it, nothing changes.

- **It's `true`, `false` or your own function,** which gets the user ID and the request. Your app stores who is suspended and why. There are no new columns, roles or admin actions.
- **It's checked once someone has proven the account is theirs,** and before anything is saved. His own checks and rate limits come first and keep their order, so a visitor can't use it to find out who is suspended.
- **It's checked again at each later step that signs in or uses something up:** the second step, the new password in a reset, and the start and end of account recovery. [Switching accounts](#account-switching) is checked too. A refusal changes nothing on the account, and doesn't use up the code it came with.
- **Starting a sign-in or password reset isn't refused.** At that point nobody has proven anything.
- **`signin_not_allowed` is the only new error code.** If your function throws, it's logged and you get `unexpected_error`.
- **It doesn't affect signing up, open sessions or identity checks.** `deleteUserSessions` ends the open sessions.

## Callbacks

His examples are whole apps, so you can add your own code to his functions. A library can't be edited like that, so `onSignup`, `onSignin` and `onAccountDeleted` are the places to add it. The names are ours.

- **They're called by name at the end of each flow.** There are no events, plugins or hooks on the database.
- **They run after the change is saved,** and after the notice emails. An action waits for them.
- **If one throws, it's logged and the action still succeeds,** like a failed notice email. It isn't tried again.
- **A new account only calls `onSignup`,** although it also gets a session.
- **They get IDs, contact details and the request,** never the user row, tokens or codes of the library. The request's body has already been read, but its cookies are there.

## Usernames

His two apps don't have usernames, and his book has no rules for them. Without the `username` option, none of this exists.

- **`set_username` and `check_username_availability`** choose the first one. Choosing a username isn't part of signing up, so his sign-up is unchanged.
- **`sign_in` and `start_password_reset` take a `username`** in place of the `emailAddress`. The error codes, limits and log events are the same as his, plus `invalid_username`.
- **A password reset by username** goes by email if the user has an email address and `password.reset` sends codes there. Otherwise it goes by text if the user has a phone number and `password.reset` sends codes there. If there's nowhere to send it, you get `user_not_found`.
- **A password reset remembers that it was started with a username,** so the page knows when to hide the email address or phone number.
- **Usernames have 3 to 31 letters, numbers, hyphens and underscores,** as in his Lucia v3 tutorial, which only allows lowercase letters. Anything else returns `invalid_username`.
- **`user` gets two columns:** `username`, which is lowercase and unique, and `display_username`, which is what the user typed.
- **No sign-in codes by username.** Those pages show the email address or phone number, so anyone could look it up.
- **Changing or removing it** needs an identity check, because you can sign in with it. The actions are copies of his for an email address, without the code: `start_username_update`, `cancel_username_update`, `verify_username_update_user_password` and `set_username_update_new_username`. Changing only the capitals, or choosing a first one, needs no check.
- **Removing it only removes the one you had when you started.** If you saved another one since, on any device, you get `conflict` and keep the new one. The name is in `identifier` of the `verification` row. A change of username doesn't end your other unfinished ones, so an older removal could otherwise delete the new name.
- **Saving a username** is limited to 5 times, until there were none for 5 minutes, like setting a password.

## Managing sign-in methods

In his apps you can change your email address and password, and add and delete passkeys. Removing the others and renaming a passkey are additions.

From his apps and book:

- **His basic app asks for the current password** before changing it.
- **Everything else needs an identity check first,** except renaming a passkey and choosing a first username. The book asks for one before registering or deleting passkeys.
- **Changing or removing a password doesn't sign out other devices.** His book leaves that to the user, and the example asks.

Ours:

- **Removing uses his update flows, unchanged until the new value is sent.** The actions that take the new email address, phone number, username or password also take `null`, which removes the current one right away. There are no extra actions or columns for it. In his apps the new value is always a string.
- **Once a new email address or phone number is waiting for its code,** that update can't remove it anymore.
- **Removing a password requires the current one** and the second step if enabled. Someone who forgot it can first update it after another allowed identity check or reset it, then verify with the new password.
- **`last_signin_method`** is checked in the transaction that removes it, so two removals at once can't both succeed. When removing a password, being able to reset it doesn't count as another way to sign in.
- **One password update flow** covers both adding and replacing a password. A passkey can authorize the update on its own. A connected provider or a fresh identity code can do so only when two-step verification is off. The server remembers if the user started without a password, so an older update can't overwrite one set in the meantime.
- **`rename_passkey`** needs no identity check, because the name is only a label.

## Passkey-only accounts and recovery codes

His book suggests giving security-conscious users the option to require passkeys, but not how. His two apps don't have it. The book says nothing about recovery codes. It is an optional extension, off unless the app sets `passkey: { allowPasskeyOnly: true }`. Without that, its actions, `recovery_code` and `user.passkey_only` don't exist, and ordinary passkeys work as in his app.

From him:

- **The flows have his shape:** a session for each one, an identity check tied to it, a confirmation, and an hour to finish.
- **Registering the replacement passkey** has the same steps and checks as our passkey registration (including `passkeyRegistrationChallenge` and `webauthnClientDataJSON`), and rotates the challenge whenever the credential is set or replaced.

Ours, with [OWASP](https://cheatsheetseries.owasp.org) where it has advice:

- **You need a passkey and recovery codes to turn it on.** Turning it on or off takes a passkey, and signs out your other devices when turning it on.
- **While it's on, every other method is refused** with `passkey_required`, including password resets and other identity checks. They are kept for when you turn it off.
- **If the app sets `enabled: false`** next to `allowPasskeyOnly`, these accounts can't sign in. They never go back to another method by themselves. If `allowPasskeyOnly` is missing while such an account exists, every action is refused and the reason is logged. `generate` doesn't drop the tables unless you pass `--allow-removal`.
- **There are 10 recovery codes** of 24 characters, with 120 random bits. They're stored as SHA-256 hashes, like his session secrets, because they can't be guessed. Each works once, and generating new ones replaces the whole set.
- **On their own they only work for passkey-only accounts.** With [two-step verification](#two-step-verification) a code only replaces the second step. For other accounts it's refused without using it up.
- **A code doesn't sign you in.** It starts a recovery that can only register a passkey. You have to use that passkey once before the old ones are deleted, which his registration doesn't ask for. Then every device is signed out and you get new codes.
- **There's no waiting period after a recovery.** The app can send a notice.
- **Losing every passkey and every code locks you out.** There is no way around it.

| Added               | What it's for                             |
| ------------------- | ----------------------------------------- |
| `user.passkey_only` | Whether the account only allows passkeys. |
| `recovery_code`     | The hashes of the unused codes.           |

## Two-step verification

His book recommends a second step for passwords, but doesn't show how to build one, and neither of his current apps has it. It is an optional extension, off unless the app sets `password: { twoFactor }`. Without that, its actions, tables and columns don't exist.

### What his book recommends

From [authentication methods](https://auth.pilcrowonpaper.com/authentication-methods) and [passkeys](https://auth.pilcrowonpaper.com/passkeys):

- **A second step next to the password,** such as a texted code or a code from an authenticator app.
- **A password reset should need the second step too.** Ours does, with the exception below.
- **No emailed codes as the second step if email also resets the password,** because the inbox alone is then enough. We allow them, and the docs mention his advice.
- **Someone who signs in with a passkey needs nothing else.** Passkeys never lead to a second step.

**The exception:** if an account has one method, and its codes go to the same email address or phone number as the reset code, the reset code is enough. Most people have one email address, so they would need a recovery code for every reset. This means someone in that inbox, or with that phone number, can reset the password, as they can without two-step verification. Authenticator apps don't have this exception, and neither does a method that uses the other channel. With more than one method, another one is always needed, and the one that got the reset code isn't offered. Signing in still takes both steps.

### What comes from his current apps

The [passwordless app](https://github.com/pilcrowonpaper/passwordless-example.auth.pilcrowonpaper.com) has the structure we extended:

- **Each flow has its own session,** with a hashed secret and an hour to finish.
- **Changes need an identity check** that is tied to that one change. Adding a method and removing one are two more changes of this kind.
- **The names of the actions** start with `start_`, `issue_`, `verify_`, `confirm_` and `cancel_`, as his do.
- **`verifyingAction`** says what a session is for, as it does in his identity verification session.
- **Emailed codes** are the ones he uses for signing in.

### What comes from his older examples

His older Lucia examples have two-step verification with authenticator apps: [one with only those](https://github.com/lucia-auth/example-nextjs-email-password-2fa) and [one with passkeys](https://github.com/lucia-auth/example-sveltekit-email-password-webauthn). They don't have emailed or texted codes as the second step.

- **The encrypted key of an app has its own row.** The one with passkeys has a `totp_credential` table with one `key` for each user. Our `two_factor` table is different: it has a row for each method, also emails and texts, and `key` is only set for an app. We added `method`, `created_at` and `last_used_time_step`.
- **A password reset records the second step apart from the first.** His have a `two_factor_verified` column. Ours is a [related record](#one-table-for-temporary-records).
- **Codes from an app** use SHA-1, 6 digits, 30 seconds and a 20-byte key. Ours can also use SHA-256 with a 32-byte key, which `totp.algorithm` turns on for new apps. The algorithm is saved with the key, so changing the option doesn't change the apps that people have.
- **The keys are encrypted** with AES-GCM. His key has 128 bits and ours has 256.
- **Guessing codes from an app is limited.** His allows 5 tries in 30 minutes. Ours allows 3, until there were none for an hour. A correct code resets both.
- **There is a recovery code.** His is a single code that turns two-step verification off and is then replaced. Ours are ten codes. Each works once, replaces only the second step, and leaves two-step verification on.
- **Signing in works differently.** His creates the signed-in session after the password, with `two_factor_verified` set to 0, and every page has to check it. Ours creates it after both steps.

### What we decided

- **It only protects the password.** Signing in with a passkey, a code or a provider never asks for a second step. Accounts that only allow passkeys aren't asked either.
- **There are three new sessions,** for the second step, for adding a method and for removing one. He has none of them.
- **A pending sign-in has its own session,** so an app can't take it for a finished one. `sign_in` and the reset code actions return `two_factor_required` as an error, and a cookie holds the pending session. Sign-in and reset use the same actions for it.
- **`verifyingAction` stays on that session,** even though `passwordResetSessionId` is only empty for a sign-in. A reset never checked the password. If its ID were ever lost, the reset is refused instead of becoming a sign-in.
- **An account can have an app, emails and texts at the same time,** and people choose one when they sign in. Each is set up on its own, after a code from it worked. Having an email address or phone number is never enough. Setting an app up again replaces only the app.
- **`user.two_factor_enabled` repeats what `two_factor` says.** It's set and cleared in the same transaction as the rows. A password sign-in reads the user anyway, so it knows whether to ask for a second step without another query or a join. That also keeps it simple for databases that don't have joins. If the two ever disagree, the flag wins and a recovery code is needed.
- **A method is removed by name,** and the page can show whether it's the last one. The last one turns two-step verification off. Confirming and cancelling take the ID the page shows, as when signing out a device.
- **Adding or removing a method ends everything that was waiting for a second step,** [other unfinished changes](#one-table-for-temporary-records), and password resets where the code was already entered. They were allowed with the methods from before. It also forgets [remembered devices](#remembered-devices).
- **Setting it up needs an identity check.** A password alone isn't enough, so a stolen one can't lock the owner out. In an app with only passwords, a code to any contact does that, and `identityVerification` can choose which ones. Once someone has a second step, only that or a passkey counts.
- **Identity checks take the password and the second step, or a passkey.** Without this, someone in your inbox could turn it off. This includes signed-in password updates. Password removal always takes both steps.
- **An email address or phone number that gets codes can't be removed** until its method is, only changed. It returns `used_for_two_factor`. Removing the password turns two-step verification off.
- **The recovery codes are the ones for passkey-only accounts.** The first set comes with setting it up, if there are none left.
- **A code from an app works once,** as [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html) says, and for up to 30 seconds after the app stops showing it.
- **`encryptionKey` can be a list,** so you can change it. A key is encrypted again with the first one the next time its app's code is used.
- **A code or key that was replaced can't finish a request already checking it.** Using an emailed or texted code checks that its hash is still the stored one, and finishing the setup of an app does the same with its pending key.
- **Texted codes have the same limit as codes from an app:** 3 tries, until there were none for an hour, for both verification and registration. At one a minute, someone with the password could guess 6 digits if they kept trying for a year. Email codes are longer and have the usual 5, with a separate counter for registration too.
- **`enabled: false`** stops new setups and nothing else. If a method is left out, people use their other ones, or a recovery code if they have no other. If `twoFactor` is missing while someone still uses it, every action is refused and the reason is logged. `generate` doesn't drop the columns and tables unless you pass `--allow-removal`.

| Added                     | What it's for                                            | Where it comes from                                   |
| ------------------------- | -------------------------------------------------------- | ----------------------------------------------------- |
| `two_factor`              | A row for each method, with the encrypted key of an app. | Ours. `key` is from his older `totp_credential`.      |
| `user.two_factor_enabled` | Whether there is at least one.                           | Ours. `passkey_only` works the same way.              |
| `verification.totp_key`   | The encrypted key of an app that's being set up.         | His older `user.totp_key`, which holds the key in use |

Only the columns of the methods an app offers exist. Without authenticator apps, `two_factor` has no `key` or `last_used_time_step`, and there is no `totp_key`.

### Remembered devices

His current apps and examples have nothing like this. It's an addition, off unless the app sets `password: { twoFactor: { allowRememberDevice: true } }`. Someone who finishes the second step of a sign-in can choose to skip it in that browser for 30 days. It has no table, column or action of its own.

From his apps:

- **It's built like his signed-in session.** `remembered_device.ts` has the functions of his `auth_session.ts`, with the same ID, secret, hash and cookie. Only the hash is stored.
- **It never signs anyone in.** The password, limits, `allowSignin`, notices and new session are the same as without it.
- **It's only for `sign_in`.** Resetting a password and his identity checks still ask for the second step.

Ours:

- **30 days, never extended.** There's no option for it.
- **A recovery code never remembers a device,** and neither does resetting a password.
- **It's stored in [`verification`](#one-table-for-temporary-records)** with the action `remembered_device`. `target_id` is the session from the last time it was used, so signing that session out from another device also forgets this one. `session_id` stays empty, because the device outlives its session.
- **Each account has its own cookie,** `remembered_device_token_` and the user's ID. A browser keeps five. One more replaces the one that was remembered the longest ago, and deletes its record too. The cookie also has the time it was made, because browsers can send them in any order.
- **`sign_out` keeps it** unless `forgetDevice` is true. Signing out all other devices keeps only this one.
- **Everything that changes how the account is protected forgets every device:** signing out everywhere, a new password or second step, account recovery and allowing only passkeys.
- **Turning the option off stops it right away,** and `cleanDatabase` then deletes the ones that are left.

The names come from products that have this feature:

| Name                                              | Where it comes from                                                                                             |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `allowRememberDevice`                             | [Okta](https://developer.okta.com/docs/reference/api/authn/)                                                    |
| `rememberDevice`                                  | Okta, Auth0 and [AWS Amplify](https://docs.amplify.aws/react/build-a-backend/auth/manage-users/manage-devices/) |
| `forgetDevice`                                    | AWS Amplify                                                                                                     |
| `remembered_device`                               | [Cisco Duo](https://duo.com/docs/adminapi)                                                                      |
| `RememberedDevice`                                | [privacyIDEA](https://github.com/privacyidea/privacyidea/blob/v3.14.1/privacyidea/models/remembered_device.py)  |
| `remembered_device_token`, `remembered_device.ts` | The same words, in the style of his cookies and files                                                           |

## Session JWTs

His apps read the session from the database for every request, and so does ours by default. The `jwt` option is based on the "Stateless tokens" page he wrote for Lucia, [which was later removed](https://github.com/lucia-auth/lucia/blob/5dbdccca6d0bdd50cbc27ca068f3144b4d886ff2/pages/sessions/stateless-tokens.md).

From that page:

- **A short JWT next to the session token.** It's signed with HS256 by default, and the session in the database still decides who is signed in.
- **It lasts 5 minutes,** his maximum. `jwt.expirationTime` can change that, up to 7 days, which is Supabase's maximum for its own.
- **Public keys if other servers check it.** He suggests Ed25519 or ECDSA. Ours has RS256, which Neon's guide names and NIST allows for longer than either.
- **`jose` signs and checks the JWTs.** It's one of the two packages he names.

Ours:

- **The JWT in the cookie only works with the session token it was created for.** It has a hash of the token, which isn't the one in the database, so signing out or switching accounts takes effect right away in that browser. It also names the app, so apps that share a key don't accept each other's cookies.
- **`session_ended_`, followed by the session ID, stays for a minute longer than a JWT lasts** after signing out. It only holds the time the session ended, and each session has its own, so no other response replaces it. Above 20, signing out deletes the oldest. Without it, two late responses could together bring the session back, one with its token and one with a JWT.
- **The cookie with the JWT is `HttpOnly`,** and the server renews it with `setCookie`.
- **JWTs for other services are separate.** `createSessionJWT` and `validateSessionJWT` are his names, and like his, they put the session in the JWT without the hash of its secret and return it. Ours also has the user ID and the other times, and an invalid JWT is an error instead of `null`, like everywhere in Auth.ts. His do both jobs. Here, `validateRequestSessionJWT` handles the one in the cookie. `createSessionJWT` takes the session, like his `createSessionJWT`, and its JWTs aren't accepted as the cookie. `validateSessionJWT` checks them, and doesn't accept the one in the cookie.
- **`/api/auth/jwks.json` and `/api/auth/.well-known/openid-configuration`** only exist with a public key. `getJWKS` returns the same keys, to host them somewhere else.
- **Every action, and `validateRequestSessionToken`, still read the database.**

## Remember me

His apps and examples have nothing like this. It's an addition, and nothing changes without it. `rememberMe: false` sends the cookies of that sign-in as session cookies, which browsers usually delete when they close.

- **Only the cookies change.** They have no `Max-Age` or `Expires`. The session on the server is the same, with the same 7 days.
- **The token in the cookie ends with `.temporary`.** The server reads the choice from there when it sends the cookie again, switches accounts or finishes a sign-in with several steps. There is no column for it. Someone who edits it only changes how long their own browser keeps the cookie.
- **It's passed once,** to `sign_in`, `start_email_code_signin`, `start_phone_code_signin`, `start_oauth_signin`, `verify_passkey_signin_webauthn_signature`, `start_signup`, `start_password_reset` or `start_account_recovery`. The first action of a passkey sign-in can run before the user has chosen.
- **The active session gets a cookie of its own,** `session_token_temporary`. The response to an older request can arrive late and set `session_token` again, and that no longer replaces the new session.
- **`session_token_not_remembered` stays when the browser closes,** for 400 days. It only holds `true`. Without it, that late response could bring the older session back. Choosing a remembered session deletes it.
- **It has nothing to do with [remembered devices](#remembered-devices),** which only skip the second step.

## Devices

His two apps can sign out this device or every device. Listing sessions and signing out some of them is an addition.

From his apps:

- **`sign_out` and `sign_out_all_devices`** are unchanged, and need no identity check.
- **The flow is a copy of deleting an account.** It has the same actions, checks, error codes and log events: `start_session_deletion`, `cancel_session_deletion`, `verify_session_deletion_user_password` and `confirm_session_deletion`. The new verifying action is `session_deletion`.
- **`getUserSessions`** is named after his `getUserPasskeys`.
- **`deleteUserSessions`** is his `deleteUserAuthSessions`. Ours is also on `auth`, so your server can sign someone out everywhere, and it deletes the unfinished changes tied to those sessions.
- **`deleteAllSessions`** is ours: `auth.deleteAllSessions()` signs every user out everywhere and deletes all session-bound verifications and remembered devices for incident response (the caller must authorize first).

From his book:

- **Signing out a specific session needs an identity check first,** so someone with a stolen session can't lock the owner out.
- **The check is tied to this one change and works once.**
- **Sessions are extended when they're used, but not on every request.**
- **Sessions aren't tied to an IP address,** because it changes for real users.

Ours:

- **`session` records `updated_at`, `ip_address`, `ip_country` and `user_agent`** when it's created and when it's extended, in the same write. `ip_country` only exists if you set `clientIPCountryHeader`. The columns are ours. Lucia v3 has none of them built in, but its docs use `ip_country` as [an example of one you can add](https://v3.lucia-auth.com/basics/sessions). `updated_at` decides when to extend it next.
- **`updated_at` is only roughly the last activity,** because it changes at most once an hour, or once every `updateAge`. There is no write for each request. When several requests arrive at once, only one of them writes.
- **The country comes from a header your host sets.** Values that aren't two letters are stored as empty, and so is Cloudflare's `XX`.
- **Headers are cut or dropped if they're too long:** 512 characters for the user agent and 45 for the IP address.
- **Signing out all other devices** uses the same flow, started with `allOtherDevices`. What to sign out is stored at the start and can't be changed when confirming. If one device was chosen and it's gone, nothing else is signed out.
- **`session_not_found`** is returned for an expired session, another user's and the current one.
- **Signing out one device and all others are two operations.** Both are based on his account deletion.

## Account switching

His apps keep one account signed in for each browser, and his book has nothing about switching. It's an addition, off unless the app sets `session: { accountSwitching: true }`. Without it, signing in over another session also deletes that one, so a slow response can't bring it back. It needs no new tables or columns.

From his apps:

- **Every sign-in makes its own session,** with his token and checks. Accounts in the same browser aren't connected to each other.
- **`sign_out` and `sign_out_all_devices`** still act on the current account.

Ours:

- **`switch_account` and `sign_out_all_accounts`** are new. `sign_out` also takes a `sessionId`, for another account in this browser. It needs no identity check, because the browser has that session's token. His device flow is for the other devices.
- **`getDeviceSessions`** returns the accounts in this browser. It doesn't extend their sessions.
- **Each account has its own cookie,** named `session_token_` and the session's ID. `session_token` is still the active one.
- **An extended session is sent as `session_token_renewed`,** and only signing in, switching and signing out change `session_token`. Otherwise a slow response could undo a switch.
- **Five accounts at most.** One more returns `account_limit_reached`, before anything is created or used up. Two sign-ins at the same moment can end up with six. They all stay until the user signs out or a session expires, and no more can be added until there are fewer than five.
- **Signing in again to an account that's already there** ends its old session in this browser.
- **Signing out an account ends all of its sessions in this browser,** because two sign-ins at the same moment can leave it with several.
- **Switching asks [`allowSignin`](#restricting-sign-in),** and a refusal keeps the current account active. It doesn't call `onSignin` or send a sign-in notice.
- **Switching ends unfinished account changes** of the account you leave, and so does adding one.
- **`createAuthClient` takes `getSessionId`,** the session a page was loaded with. If another one is active, the action returns `invalid_session_token` and no cookies are cleared.

## Application actions

His apps have a session for each of their own sensitive changes, such as deleting an account. They have none for what your app does. `applicationActions` is an addition, and without it none of this exists.

From his apps:

- **Its session is based on his account deletion session,** and also keeps the name of the action and your operation ID. It lasts an hour from when it started.
- **It uses his identity check.** The new verifying action is `application_action`.
- **`verify_application_action_user_password` and `cancel_application_action`** are adapted from the ones for deleting an account, with the same kind of checks, error codes and log events. The operation ID and the way cancelling works are ours.

Ours:

- **Your server starts and finishes it,** with `startApplicationAction` and `completeApplicationAction`. They aren't actions, because the browser can't be trusted to say what is being confirmed. They only accept a `POST` request that would also be allowed at `/api/auth/action`.
- **Starting makes the operation ID if you don't pass one,** for operations without details to save. Finishing always needs it from the page.
- **`completeApplicationAction` needs the same `action` and `operationId` as the start.** It deletes the session in one statement that checks everything again, so it works once.
- **Both client actions take the `operationId` the page shows,** in place of the ID that [other actions take](#cookies). If another tab has started a new one, they return `conflict`.
- **Starting one ends the one before** in the same browser session, with its identity check. His other flows leave the old row until it expires.
- **You can cancel at any time,** with any sign-in methods. `cancel_identity_verification` returns `conflict` for an application action, so that ending one always takes its `operationId`.
- **Only the action's name is logged,** not the `operationId`.

## Go to TypeScript

- **Errors are thrown** instead of returned.
- **Several return values become an object:** `const { session, sessionToken } = …`
- **The common part of checking a token is shared.** His apps repeat it for every flow: each session has its own `compareSecretAgainstHash`, and each function such as `validatePasskeyDeletionSessionToken` parses the token, finds the record and compares the secret itself. Ours has one `compareSecretAgainstHash`, and those functions pass what differs to `validateFlowSessionToken`: how to find the record, the error for an invalid token and the name of the session in the logs. The checks, their order and the errors are the same. Signed-in sessions, email address updates and password resets still do it themselves, because they also extend the session or can read more with it. So does the list of accounts on a device, which reads all of them at once.
- **JSON keys are camelCase,** such as `signupSessionToken` instead of `signup_session_token`. Action names, error codes and base cookie names are unchanged, except for [`session`](#auth_session-is-session) and [`complete_code_signup`](#complete_code_signup).

## Endpoint

- **The endpoint is `POST /api/auth/action`.** His is `/action`. `basePath` changes the `/api/auth` part.
- **`trustedOrigins`** lets apps on other subdomains call one auth server. His apps only accept `Sec-Fetch-Site: same-origin`. We also accept an `Origin` on that list, which is how his book says to do it.
- **`createAuthClient`** gives you a typed `sendAction` and takes `baseURL`, `basePath` and `fetch`, and `getSessionId` for [account switching](#account-switching). By default your editor suggests every action. With `createAuthClient<typeof auth>()` it only suggests the ones you've set up on the server, and only takes the identifiers you've set up.
- **A response that isn't 2xx throws `AuthRequestError`,** with its `status`. His `sendActionRequest` throws a plain `Error` with the same message. Both cancel the response body, but ours doesn't wait for it, so a body that can't be cancelled never hides the error.
- **An error from `fetch` is thrown unchanged.** His `sendActionRequest` puts it in the `cause` of a new `Error`. If the response isn't valid JSON, both throw the error from reading it.
- **JSON that isn't an action result throws a `TypeError`.** We check `ok`, `requestId`, and `values` or `errorCode`. His `sendActionRequest` returns whatever is in their place, so `{}` becomes an error without a code.
- **The site's address comes from the request, or a static `origin`.** His passwordless app reads it from an `ORIGIN` setting. Here you can leave `origin` out to read from the request, or set `origin` to fix the OAuth callback URL, fallback origin and `Secure` cookie flag (unless an HTTPS caller in `trustedOrigins` overrides the WebAuthn origin, relative redirects and `Secure` flag).
- **Request IDs are always random.** His come from Railway's header when there is one.
- **`clientIPAddressHeader`** changes which header has the visitor's IP address. The default is his, `X-Real-IP`.
- **`clientIPCountryHeader`** says which header has the visitor's country. It's off by default, and then `session` has no `ip_country`. See [Devices](#devices).
- **Your host limits header size and slow requests.** His servers allow 16 KiB of headers and 30 seconds to send a request. The 16 KiB limit on the request body is in the library.
- **Built-in HTTP security headers.** `auth.handleRequest` sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` (non-204), `Cache-Control: no-cache, no-store, must-revalidate` (non-204), and `Clear-Site-Data: "cache"` on successful `sign_out`, `sign_out_all_devices`, `sign_out_all_accounts` and `confirm_account_deletion`.
- **Internal errors** are logged as `action_internal_error` in actions, as in his basic app, and `request_error` in page functions, as in his passwordless app.
- **Actions only pass the message when they log an internal error.** His pass the request ID, IP address and action name to `logActionInternalError` every time, so an action can log an error under the name of another one. Ours are set once for each request, right before its action or the OAuth callback runs, and `logActionInternalError(server, message)` reads them from there. The logs are the same. Request events, emails and texts still get the request ID and IP address as arguments, as in his.
- **`logs`** turns each kind of log on or off. Only internal errors and cleanup runs are on by default. With `logs.actionResult` on, you also get `action_success_result`, `action_error_result` (a wrong password, for example, is an `action_error_result`), and `request_rejected` (`{ type: "request_rejected", timestamp, requestId, clientIPAddress, status, reason }`) for pre-action HTTP rejections (`rate_limited`, `untrusted_origin`, `invalid_content_type`, `invalid_request_body`, `unknown_action`, `disabled_action`, `invalid_action_values`). Log lines escape `\r`, `\n`, `\u2028` and `\u2029` to keep JSONL single-line. If you leave `logs.actionResult` out, the terminal says why an action was refused while `NODE_ENV` is `development`.

## Database

- **You choose the database.** His apps use SQLite. Ours takes Drizzle on SQLite or Postgres, MongoDB, your own SQL functions through `sqlAdapter`, or your own `DatabaseAdapter` for a database without SQL. `drizzleAdapter` and `sqlAdapter` remove structured `params` properties from errors before logging or throwing, and keep error messages and stack traces. `drizzleAdapter` also replaces a query error that includes parameters with its underlying cause. `mongodbAdapter` doesn't strip anything, and turns duplicate-key errors into `DatabaseConstraintError`.
- **The functions have no SQL.** His write their queries in each function. Ours describe what to find or change, and one adapter turns that into SQL.
- **Fixed lists of steps** replace his open transactions, because some databases, such as Cloudflare D1, don't have open ones. If Postgres refuses a list because of another one at the same time, or stops it because the two wait for each other, it's tried up to 5 times.
- **Finishing an email address change checks the address when it reads the change.** His app checks in a query of its own, after the code. The database still refuses an address that someone takes in between, and the action then returns `conflict`. If someone gives the address up in between, the action still says it is used, and trying again works. Finishing a password reset reads the user with the reset in the same way.
- **Deleting an account or signing out also deletes everything tied to it directly.** His apps turn on foreign keys for each connection and rely on those. Your database might not have them on.
- **You create the tables.** `npx @auth-ts/auth generate` writes them for the methods you use. His apps create them on startup, and delete everything when the tables change.
- **The IDs can be yours.** His are random strings, and so are ours by default. An app can also have integers, UUIDs or its own function, for every table or for each. When the database makes the IDs of users, a passkey can't have the user ID as its user handle, because the browser needs one before the user exists. `passkey.webauthn_user_handle` is only there then.
- **Columns keep his names where we have the same one.** The exceptions are below. The ones we added are in his style. `plural` and `camelCase` change them all.
- **`identity_verified` is the name everywhere.** His basic app calls it `user_identity_verified` and his passwordless app `identity_verified`.
- **Flags are `BOOLEAN` on Postgres.** On SQLite they are `0` or `1`, as in his apps. He reads them with `ColumnBool`. Here the adapter turns them into `true` and `false`, so no function sees the numbers.
- **`session` is the table of signed-in sessions.** His current apps call it `auth_session`. Lucia v3 and its examples call it `session`. [Everything else](#auth_session-is-session) uses that name too.

| Added                                                          | Why                                                                                                                                                                                                |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session.expires_at`                                           | Sessions expire, as in Lucia v3. It also has an index.                                                                                                                                             |
| `session.updated_at`, `ip_address`, `ip_country`, `user_agent` | See [Devices](#devices).                                                                                                                                                                           |
| `user.name`, `user.picture`                                    | See [OAuth](#oauth). Both can be empty.                                                                                                                                                            |
| `user.updated_at`                                              | When the user's row last changed. It's set in the query that changes it, never goes back, and starts as `created_at`. Signing in only changes it if a provider fills in a missing name or picture. |
| `verification.updated_at`, `oauth_account.updated_at`          | When the row last changed, such as for a new code or token. Only the database has them. Saved in the query that changes it.                                                                        |
| `rate_limit` table                                             | Attempts are counted in the database. See the next section.                                                                                                                                        |

`password_hash` and `password_salt` can be empty, for accounts without a password. `email_address` can be empty, for accounts without an email address. It only exists if you set `emailAddress` or a provider in `oauth`.

**Dates have milliseconds,** and are a `Date` in the code. SQLite saves them as a number, and the other databases as dates. The dates in a JWT and in a cookie are in whole seconds. This is our decision, not his.

### One table for temporary records

His apps have a table for each kind of pending operation, such as `signup_session` and `password_reset_session`. Ours keep them all in one `verification` table, together with [remembered devices](#remembered-devices). Each record has its own expiration. This is our decision, not his. Permanent credentials keep their own tables. He once wrote that [accounts and tokens don't belong in the same one](https://github.com/lucia-auth/lucia/discussions/728).

Only the storage is shared. Each operation is still a session of its own, with his functions, cookie, secret, checks, error codes and hour to finish:

- **`action` says what a row is.** Every query checks it, so the token of one operation is never accepted for another.
- **The row of the operation comes first,** and what belongs to it has rows of its own. An identity check, an emailed code, a texted code and the second step of a password reset each have one, so none of them replaces another. They end with the operation.
- **Each of those steps has its own `identity_verified`.** The first step of a password reset is on the reset, and the second is on a related row. A password that was entered before a second step is on a row that belongs to the identity check, and never confirms the change by itself.
- **`target_id` follows his `target_user_id`,** the ID of the new user in his `signup_session`. If the [database makes that ID](apps/docs/content/docs/database.mdx#ids), there is none before the end of the sign-up, so it's the user handle of the passkey instead. Ours also holds what his `verifying_action_id` and `passkey_deletion_session.passkey_id` do, and the IDs of connected accounts, sessions and your own operations. `verifying_action_id` wouldn't describe a passkey or a session, and Lucia has no column like it.
- **`target_id` isn't a foreign key,** because it can point to different tables. His `verifying_action_id` isn't one either, for the same reason. But his `passkey_deletion_session.passkey_id` is, and sharing a table gives that up. It also gives up the ones we could have for a connected account, a device and the password reset a second step belongs to. Our queries check and delete these themselves. `user_id` and `session_id` are still foreign keys.
- **Changing or removing something you can verify with ends your other unfinished changes,** on every device and even if you verified already. That's the password, email address, phone number, a passkey, a connected account, the two-step methods, and the recovery codes while two-step verification is on. Otherwise someone who used a leaked password could still delete the account after it was changed. This is our decision, not his.
- **What was decided at the start is in the action.** The server distinguishes `initial_password_update` from `password_update` internally so a password set in between can't be replaced. It records a successful current-password check in `identifier` so only that check can authorize removal. Turning passkey-only sign-in on and off, signing out one device or all others, and resetting by username work the same way.

| Column                                                                   | What it holds                                                                                                         | Where the name comes from                                                               |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `id`, `secret_hash`, `created_at`                                        | The session, as in each of his tables.                                                                                | His apps                                                                                |
| `action`                                                                 | What the row is.                                                                                                      | Ours. His `verifying_action` is similar.                                                |
| `target_id`                                                              | What it's about: the row it belongs to, a passkey, a connected account, a session, a new user's ID or your operation. | His `target_user_id`, for more than users.                                              |
| `user_id`, `session_id`                                                  | Who started it, and in which signed-in session.                                                                       | His apps. His is `auth_session_id`.                                                     |
| `updated_at`                                                             | When this row last changed. A change of a related row doesn't count.                                                  | Ours                                                                                    |
| `expires_at`                                                             | An hour after it started, or 30 days for a remembered device. His apps calculate it from `created_at`.                | Lucia v3                                                                                |
| `identity_verified`                                                      | Whether this step is verified. For a sign-up, it's the email address or phone number.                                 | His apps                                                                                |
| `identifier`                                                             | The email address, phone number, provider, or name of an action.                                                      | Ours                                                                                    |
| `code_hash`, `code_salt`                                                 | Every emailed or texted code.                                                                                         | His `email_code_hash`, shortened                                                        |
| `passkey_verification_challenge`                                         | The challenge for passkey registration and verification.                                                              | His `identity_verification_session`. His `passkey_signin_attempt` calls it `challenge`. |
| `webauthn_credential_id`, `webauthn_authenticator_id`, `cose_public_key` | A passkey that is being registered.                                                                                   | His `passkey` table                                                                     |
| `backup_eligible`, `sign_count`                                          | [What else its authenticator said](#passkey-checks). `passkey` has them too.                                          | WebAuthn                                                                                |

The ones for [OAuth](#oauth) and [authenticator apps](#two-step-verification) are above. Columns only exist for the methods an app uses.

**Without passkeys, `passkeyVerificationChallenge` is null.** His identity verification session always has one. If you turn passkeys on while an identity check is open, that one can't be verified with a passkey and the user has to start again.

His `_database` table is left out. It only tracked when to delete and recreate the others.

## Rate limits

His limits give back one attempt at a time: 5, then 1 every minute or every 30 minutes. Emails to someone without an account work the same way in ours. Our other limits count attempts and start again once there were none for a while. Either way, the database checks and saves an attempt in a single statement, and one that is refused changes nothing.

| Limit                                                                                                | His                | Ours | Ours starts again after |
| ---------------------------------------------------------------------------------------------------- | ------------------ | ---- | ----------------------- |
| Most of them, such as passwords and 8-character email codes (including email 2FA)                    | 5, then 1 a minute | 5    | 5 minutes               |
| Texts to someone without an account                                                                  |                    | 3    | 60 minutes              |
| All 6-digit code checks (SMS sign-up/update/sign-in/reset, SMS/TOTP 2FA verification & registration) | 5 in 30 minutes    | 3    | 60 minutes              |
| Starting a passkey or OAuth sign-in from one IP address                                              |                    | 20   | 5 minutes               |
| Texts to one number                                                                                  |                    | 1    | 30 seconds              |
| Texts from one IP address                                                                            |                    | 6    | 45 minutes              |

With these, someone who keeps trying without a break gets fewer attempts than with his. Someone who stops gets all of them back at once.

Emails to someone without an account, such as for a sign-up or a new email address, are limited to 5, then 1 every 30 minutes, as in his apps. With `rateLimit: "memory"`, this is his code. In the database, the timing differs in one case. His 30 minutes always run from the first email. Ours start over with the first email after all 5 are back, so the ones after that can come back up to 30 minutes later than his.

He counts attempts in memory. We count them in the database by default, because each running copy of a serverless app would keep its own count. `rateLimit` can also be `"memory"`, your own function or `false`. The limit of requests per IP address is his: 100, then 1 more every second. It's counted in memory, unless `rateLimit` is `false`. It covers the auth endpoint, where his covers every page too.

Sign-in and password reset codes have their own limit for each user, and both kinds of code share it. His apps allow 5, then 1 every 30 minutes, so a stranger could use up the limit and keep you from signing in for a long time. For that reason, his book says not to limit how many codes or attempts an account can have at once. It says nothing about limiting emails, and without a limit anyone could flood your inbox. Codes to confirm it's you have a separate limit with the same numbers.

Texts are counted separately from emails, and have the same limits except for the ones above. They cost money, so there are two more, in the table above. Codes to confirm it's you have their own 30 seconds, so a stranger can't hold them up.

All 6-digit code verification limits — texted codes for sign-up/phone-number update (`phoneNumberVerificationRateLimit`), phone-code sign-in (`userPhoneCodeVerificationAuthenticationRateLimit`), SMS password reset (`userPasswordResetPhoneCodeVerificationRateLimit`), and SMS/TOTP two-step verification and registration (`userTwoFactorCodeVerificationRateLimit`, `userTwoFactorRegistrationCodeVerificationRateLimit`) — reset when a valid code is entered (with the built-in limits). Eight-character emailed two-step codes use separate counters (`userTwoFactorEmailCodeVerificationRateLimit` and `userTwoFactorRegistrationEmailCodeVerificationRateLimit`) with the standard 5 attempts and 5-minute window.

Starting a passkey sign-in (`start_passkey_signin`) or an OAuth sign-in (`start_oauth_signin`) is limited to 20 attempts per 5 minutes per IP address (`passkeySigninClientIPAddressRateLimit`, `oauthSigninClientIPAddressRateLimit`), returning `rate_limited`, so visitors cannot flood the `verification` table with unauthenticated challenges or states. His passwordless app has no dedicated action limit on `start_passkey_signin`.

Recovering an account with a recovery code is limited to 5 attempts for each IP address. The limits of the second step are in [Two-step verification](#two-step-verification).

All IP address limits count an IPv6 network (`/64`) as one address, because anyone on it can switch between its addresses, and normalize IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) to their canonical IPv4 address. His apps count each address by itself.

The IP address limits only work if your host sends the header. With the built-in limits, a text refused by the number's own limits doesn't count for the IP address. With your own `rateLimit` function, it does. A text your provider fails to send counts either way.

## Cleanup

Expired data is deleted by `auth.cleanDatabase()`, which your host runs every night. His apps have a timer that does it. Ours throws an error if it fails, so your host can tell. It deletes the expired rows of every flow, where his passwordless app deletes old users, sign-ups and passkey sign-in attempts and leaves the rest to foreign keys. His also deletes every account after 24 hours, because they are demos. Ours doesn't.

## Example pages

- **Accounts:** the header has a menu to switch, add and sign out accounts. Signing in or switching loads a new page. The pages don't delete the sign-in cookie when a session is invalid, because that could undo a switch.
- **Theme:** both examples follow the system by default. The header lets people choose Light, Dark or System with `next-themes`.
- **Signing in** with the password empty sends a code to the email address or phone number you entered. With a username you have to enter your password.
- **The [live demo](https://demo.authts.dev)** has no email or text message provider, so you sign up with GitHub. You can add a passkey and sign in with it next time.
- **Entering your password to confirm it's you:** "Cancel" goes back to the other ways to confirm.
- **Resetting a password with a username** shows "the email address on your account" or "the phone number on your account". For other resets the pages show the address or number you entered.
- **Naming your passkey while signing up** has a "Cancel" button, in case sign-up has closed by then.
- **Naming your new passkey while recovering an account** has a "Cancel" button, in case sign-in isn't allowed by then.
- **Left out:** the footer, the notices about his demos, and the request ID on the error page.
