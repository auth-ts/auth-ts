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
filled in place. Keeping a key also keeps its existing `jwks.json`, or writes
one from that key when the file is missing. A `JWT_PRIVATE_KEY` or
`AUTH_SECRET` set only in the process environment is kept too and never written
to the env file. For a key in the environment with no `jwks.json`, it asks
whether to write the key set from that key or make new keys; `--yes` and no
terminal always use the existing key. Approved
replacement updates every assignment of that variable, including duplicates.
The key set is written first, then the env file. If the key set can't be
written, nothing is saved. If the env file then fails, the key set is put back
as it was.

`--out` moves the key set, `--env` moves the variables, and `--alg RS256` or
`--alg EdDSA` switches from the default ES256. `--yes` skips the save question;
replacing an existing key still requires an interactive answer. With `--yes`
and no terminal, it exits with an error when both variables are already set
and `jwks.json` exists. An unreadable
env file stops the command before either file is written.

Full documentation: [authts.dev](https://authts.dev/docs/reference/cli)
