# @auth-ts/cli

The command line for [`@auth-ts/core`](https://www.npmjs.com/package/@auth-ts/core).

```bash
npx @auth-ts/cli keygen
```

`keygen` generates a signing key, the public key set that verifies tokens
signed with it, and `AUTH_SECRET`. It asks whether to append `JWT_PRIVATE_KEY`
and `AUTH_SECRET` to `.env` and write the key set to `public/jwks.json`, then
prints what it wrote once the writes succeed, or all three when it writes
nothing. Nothing is written
unless you say yes or pass `--yes`, and a variable the env file already sets is
never overwritten without being asked about first.

Existing assignments are recognized with indentation, `export`, or spaces
around `=`. An empty value, such as `AUTH_SECRET=""`, counts as unset and is
filled in place. Keeping a key also keeps its existing `jwks.json`. Approved
replacement updates every assignment of that variable, including duplicates.
The key set and the env file are each written to a temporary file first and
moved into place, so neither is left half written. A `.lock` file beside the
env file keeps two runs from mixing their key and key set. The key set moves last,
after the env file holds its key. If that move fails, the key set stays beside
`jwks.json` under a `.tmp` name; rename it to `jwks.json`.

`--out` moves the key set, `--env` moves the variables, and `--alg RS256` or
`--alg EdDSA` switches from the default ES256. `--yes` skips the save question;
replacing an existing key still requires an interactive answer. With `--yes`
and no terminal, it exits with an error when both variables are already set. An unreadable
env file stops the command before either file is written.

Full documentation: [authts.dev](https://authts.dev/docs/reference/cli)
