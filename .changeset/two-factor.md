---
"@auth-ts/auth": minor
---

Add two-step verification for passwords with `password: { twoFactor }`. After their password, people enter a code from an email, a text or an authenticator app, or a recovery code. It also covers resetting, changing and removing the password, and every identity check of the account. Signing in without a password stays as it is.

It's off by default and changes nothing for apps that don't set it. To add it, generate the tables again and apply the migration.
