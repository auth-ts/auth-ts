---
"@auth-ts/auth": minor
---

Support TypeScript 5.4 and newer. Apps that emit declarations can now export `sendAction` by itself, such as `{ send: authClient.sendAction }`. `ActionInputParameter` takes `typeof auth` as an optional second type, for only the values that your configuration takes.
