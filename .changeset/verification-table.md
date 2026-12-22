---
"@auth-ts/auth": minor
---

Keep temporary records in one `verification` table: every pending operation, and remembered devices. Each has its own expiration. The largest schema goes from 31 tables to 8, and an app with email addresses and passwords has 4. Signed-in sessions are in `session` instead of `auth_session`.

The schema only has the columns your app uses. `user.email_address` needs `emailAddress` or a provider in `oauth`, `session.ip_country` needs `clientIPCountryHeader`, and the columns for codes, passkeys, OAuth and authenticator apps need those methods.

The codes that verify an email address or phone number are now hashed, like the sign-in codes. Sending one again makes a new code, and the last one stops working. The sessions you read on the server have its hash and salt instead of the code, such as `emailAddressVerificationCodeHash`.

Add `allowRememberDevice` to `password: { twoFactor }`. It's off by default. With `true`, people can skip the second step of a password sign-in in one browser for 30 days. Pass `rememberDevice: true` when verifying the second step, and `forgetDevice: true` to `sign_out` to forget it.

`redirectURL` and `errorURL` are now optional when starting OAuth. Each one is `/` if you leave it out.

`operationId` is now optional in `startApplicationAction`. It makes one if you don't pass it, and returns it either way.

If you already have the tables, create them again. When you migrate, rename `auth_session` to `session` to keep people signed in. If you have `totp_credential`, rename its `encrypted_key` to `key`, and then move it to `two_factor` with [the guide](https://authts.dev/docs/database#move-accounts-to-more-than-one-method) to keep authenticator apps working. The tables for pending operations can be dropped. Anyone in the middle of one has to start it again.
