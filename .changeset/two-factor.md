---
"@auth-ts/auth": minor
---

Add two-step verification for passwords with `password: { twoFactor }`. After their password, people enter a code from an authenticator app, an email or a text, or a recovery code. An account can have all three set up at once, and people choose one. It also covers resetting, changing and removing the password, and every identity check of the account. Signing in without a password stays as it is.

It's off by default and changes nothing for apps that don't set it. To add it, create the tables again.

`auth.getUser` returns `twoFactorEnabled`, and `auth.getUserTwoFactorMethods` returns the methods someone set up. `start_two_factor_deletion` takes the `twoFactorMethod` to remove, and the others stay. The pending second step and identity check have `twoFactorMethods`, the ones people can choose from.

If your tables have `user.two_factor_method` and `totp_credential`, follow [Move accounts to more than one method](https://authts.dev/docs/database#move-accounts-to-more-than-one-method) to keep everyone's second step. Don't apply the migration that drizzle-kit writes for it.
