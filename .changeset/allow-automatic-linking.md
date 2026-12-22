---
"@auth-ts/auth": minor
---

Add `allowAutomaticLinking` to the settings of an OAuth provider. It's `true` by default. With `false`, signing in with a new account at that provider doesn't connect it to the user who has the same email address. They get the error `email_address_already_used` and can connect it from their account settings.
