---
"@auth-ts/auth": patch
---

Keep a new username when an older removal finishes after it. Removing a username now only removes the one the person had when they started, and returns `conflict` if they saved another one since. A removal someone started before you update returns `conflict` too, so they have to start again.

`generate` no longer takes your app for a new one when `auth-schema.ts` was moved or deleted. It compares your config with your Drizzle migrations, or with a schema it wrote somewhere else, and refuses to remove what your users saved unless you pass `--allow-removal`. If it finds neither, it says so. It checks your migrations when `auth-schema.ts` is there too, so an older one can't hide newer tables.
