---
"@auth-ts/auth": patch
---

`auth-ts generate` is simpler, and only compares your config with the file it replaces: `auth-schema.ts`, or the one you choose with `--output`. It no longer looks for older schemas or reads your migrations, so tables of your own can't stop it anymore.

It still refuses to remove what users saved without `--allow-removal`, if that file has it. If you deleted, moved or restored an old version of the file, it can't notice what the next migration deletes. So [keep it in Git](https://authts.dev/docs/database#keep-auth-schemats-in-git), and read every migration before you apply it. When the file is missing, `generate` says that it compared nothing. The docs also have an optional check for CI.

It now also notices that your config changes the type of your IDs if `id` isn't the first column of its table.
