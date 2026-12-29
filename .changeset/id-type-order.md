---
"@auth-ts/auth": patch
---

`auth-ts generate` now always notices that your config changes the type of your IDs. It missed this for a table whose `id` wasn't its first column, in `auth-schema.ts` or in a migration, and wrote the new schema without `--allow-removal`.

It also finds passkeys, connected accounts, second steps and recovery codes in a migration if you renamed their table by hand, such as `passkeys` next to `verification`. Before, turning off passkeys then wrote a schema without them, if `auth-schema.ts` was missing or older than the migration.
