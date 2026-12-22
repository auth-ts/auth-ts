---
"@auth-ts/auth": minor
---

Add two-step verification for passwords with `password: { twoFactor }`. After their password, people enter a code from an authenticator app, an email or a text, or a recovery code. An account can have all three set up at once, and people choose one. It also covers resetting, changing and removing the password, and every identity check of the account. Signing in without a password stays as it is.

It's off by default and changes nothing for apps that don't set it. To add it, generate the tables again and apply the migration.

`auth.getUser` returns `twoFactorEnabled`, and `auth.getUserTwoFactorMethods` returns the methods someone set up. `start_two_factor_deletion` takes the `twoFactorMethod` to remove, and the others stay. The pending second step and identity check have `twoFactorMethods`, the ones people can choose from.
