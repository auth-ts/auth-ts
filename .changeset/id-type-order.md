---
"@auth-ts/auth": patch
---

`auth-ts generate` now always notices that your config changes the type of your IDs. It missed this for a table whose `id` wasn't its first column, in `auth-schema.ts` or in a migration, and wrote the new schema without `--allow-removal`.
