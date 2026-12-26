---
"@auth-ts/auth": minor
---

`sendAction` throws an `AuthRequestError` with the `status` if the response isn't 2xx, so you can tell a `429` from other failures. Import it from `@auth-ts/auth/client`. The message is the same as before, and `fetch` and JSON errors are still thrown unchanged.
