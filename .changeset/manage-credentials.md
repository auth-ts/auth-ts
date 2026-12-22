---
"@auth-ts/auth": minor
---

Let people manage how they sign in. They can rename passkeys, set a first password, and remove their email address, phone number, username or password as long as another way to sign in is left. With `passkey: { allowPasskeyOnly: true }`, which is off by default, they can allow only passkeys and recover their account with one-time recovery codes.

`set_username` now only saves a first username. Change it with `start_username_update`. Create the tables again after updating: `username` and `allowPasskeyOnly` need new ones.
