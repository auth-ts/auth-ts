---
"@auth-ts/auth": minor
---

Add `@auth-ts/auth/adapters/mongodb`, a `DatabaseAdapter` for the official MongoDB driver. `createCollections` creates the collections and indexes. `mongodb` 6.22, 7.9 or 8 is an optional peer dependency, so only apps that use the adapter need it.
