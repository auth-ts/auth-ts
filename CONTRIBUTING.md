# Contributing

## Changing the tables

After you change `packages/auth/src/schema.ts`, run this:

```bash
pnpm update-examples
```

It updates the tables in the SQL examples:

- **Neon** has no migrations. `pnpm dev` runs `drizzle-kit push`.
- **D1** and **Next.js** each have a single migration, which is replaced each time. This also deletes the example's local database with everything in it, so stop its dev server first.

Each of the two has a `scripts/reset-schema.ts`, which checks everything before it deletes anything. It names the path and changes nothing if it finds any of these:

- Anything else in `migrations`, such as a second migration with any name, or a file of yours
- Anything else next to the local D1 databases, such as a backup or a database with another ID
- A symlink, or a folder in place of a file, where it would delete something
- A folder that it can't delete from

Move what it names somewhere else, and run the command again. `pnpm update-examples` checks both examples with `check-reset` before it changes either of them.

The MongoDB adapter reads `schema.ts` itself, so it needs no update. It creates new collections and indexes the next time `pnpm dev` runs in the example. It only saves a default in new records, and `createCollections` never changes the ones that exist. A column with a default therefore also needs code that adds the value to them.

A new column has to work for apps that already have users, on the SQL drizzle-kit writes by itself:

- **Make it optional, or give it a default.** Neither database can add a required column without one to a table with rows.
- **Make it unique with an index,** not on the column. SQLite can't add or drop a unique column, so drizzle-kit creates the table again and drops the old one. That deletes every row that refers to it.
- **Make a unique column optional.** With a default, every user would get the same value.
- **Don't let an optional column refer to another table.** SQLite can't drop a column with a foreign key either, so removing the option would do the same.

**Use `TIME` for a date.** It's a `Date` in the code, and [the docs](apps/docs/content/docs/database.mdx#how-dates-are-saved) say how each database saves it. Only the shared statements and the MongoDB adapter convert it, so nothing else should. Times that are only calculated with, such as `reset_at`, are numbers.

The `option_migrations` tests turn every option on and off in tables with data, on SQLite, D1 and Postgres, with Drizzle 0.45 and 1.0. They fail if drizzle-kit creates a table again, or if anything disappears that the option didn't save. Add new options to `tests/helpers/option_migrations.ts`, with what they save.

`removal_checks.test.ts` uses the same options. It fails if `auth-ts generate` would leave out a table, column or index without refusing first. Add new ones to `protectedData` in `src/removal_checks.ts`, and to [the docs](apps/docs/content/docs/database.mdx#what-generate-protects).

`drizzle_push.test.ts` reads what `drizzle-kit push` would do. On SQLite and D1, version 0.31 takes a default of `false` or `0` for a missing one, and proposes to delete every row before it adds the column. The docs warn about this for users. Don't add a column with such a default to another table without adding it to the warning.

`id` in `database` changes the type of the IDs, and of every column that refers to them. Add a column that holds the ID of a user or session with `references`, so it gets the right type. `id_migrations.test.ts` compares the SQL and Drizzle tables of each kind.

Don't add more migrations to the examples. Nothing has been released yet, so there's no old data to migrate. That changes [after the first release](#testing-upgrades-between-releases).

If `pnpm dev` says a table already exists in the D1 example, someone replaced the migration. Stop the dev server, delete the example's local database with everything in it, and run `pnpm dev` again:

```bash
pnpm --filter tanstack-start-d1 reset-database
```

It changes no migrations. It refuses like `update-schema` if there's anything else next to the database, but other migrations don't stop it.

## Changing the examples

The D1, Neon and MongoDB examples show the same app, and each can be copied on its own. They share no code, so make every change under `src` in all three. `apps/docs/tests/examples.test.ts` fails if a file is different or missing in one of them:

```bash
pnpm --filter docs test examples
```

If a file has to be different because of the database, add it to `exceptions` in that test:

- **List a single file,** never a directory, and give the reason.
- **Set `text`** if only a few lines are different, with those lines for each app. The rest of the file still has to match.
- **Set `apps`** if only some of the apps have the file.

The test doesn't compare anything outside `src`, such as `package.json` and migrations, or files that Git ignores.

The [Next.js example](examples/nextjs-app-router) is a smaller app, only for email codes. Its files are [the guide](apps/docs/content/docs/nextjs.mdx), which includes them, so change them there. Keep `next.config.ts` like the one of `create-next-app`. `nextjs_example.test.ts` checks that the files and forms it shares with the first sign-in are the same, and `test:apps` builds it with and without Cache Components.

The [configurator](apps/docs/src/lib/config.ts) has its own files and pages, and `pnpm --filter docs test:apps` [builds and signs in to them](apps/docs/README.md#test-the-apps-from-the-configurator). The README, the installation guide and the first sign-in have the same files, which `config.test.ts` compares. Change the configurator first, then copy the file to them.

## Adding an action

`check_username_availability` is a small one: it takes one value, needs one option and reads no cookies. Search for its name to see every place it's in.

1. **Declare it** in `Actions` in [action_definitions.ts](packages/auth/src/action_definitions.ts), with its `values`, `result` and errors. `sessionToken` and names that end in `SessionToken` are cookies, which the browser's code never sees.
2. **Say when it's on** in `actionRules`, in the same file. This one has `options: ["username"]` and `methods: null`, which means it needs no method. The endpoint and the typed client both use this entry. `ends` is for [cookies](#cookies).
3. **Write the handler,** here `checkUsernameAvailabilityAction` in [username_actions.ts](packages/auth/src/username_actions.ts). Return an error for everything you expect. For anything else, call `logActionInternalError` and return `unexpected_error`.
4. **Add it to `actionHandlers`** in [routes.ts](packages/auth/src/routes.ts). Read each value with `actionValues`, which refuses a wrong type with a `400`.
5. **Describe it** in [action_hints.ts](packages/auth/src/action_hints.ts), on one line. Editors and the reference show this text.
6. **Add valid values** to `cases` in [helpers/actions.ts](packages/auth/tests/helpers/actions.ts), with the cookies it reads, in order. Shared tests then send it in many setups, with a failing database and four times at once. Only the actions in `withoutConflict` in [sessions.test.ts](packages/auth/tests/sessions.test.ts) aren't sent at once, because Pilcrow's basic example has no error for that.
7. **Test when it's on and off.** Add a condition to `allowed` in [options.test.ts](packages/auth/tests/options.test.ts) if its name doesn't match one that's there, and calls with and without the option to [autocomplete.test.ts](packages/auth/tests/autocomplete.test.ts).
8. **Test what it does,** as [username.test.ts](packages/auth/tests/username.test.ts) does.
9. **Add it to a list** in [pilcrow_actions.test.ts](packages/auth/tests/pilcrow_actions.test.ts). The first two are only for the actions in Pilcrow's examples. Ours go in another one, such as `usernameActions`. Explain a new feature in [PILCROW_DIFFERENCES.md](PILCROW_DIFFERENCES.md).
10. **[Update the docs and examples.](#updating-the-docs-and-examples)**

**Logging:** results and internal errors are logged under the right name by themselves. If the action changes something, also log an event from [request_events.ts](packages/auth/src/request_events.ts), as `set_username` does. Checking a name changes nothing, so it has none. Pass the handler's `server` to these functions. Its `actionContext` has the action's name, the request ID and the IP address.

**What is checked:** after step 1, `typecheck` fails until steps 2, 4, 5 and 6 are done. In step 6, it also fails if a cookie other than `sessionToken` and `applicationActionSessionToken` is missing. It finds unknown options and cookies, input keys that the action doesn't have, and values or errors that don't fit its result. [typed_action_rules.ts](packages/auth/tests/helpers/typed_action_rules.ts) and [typed_action_handlers.ts](packages/auth/tests/helpers/typed_action_handlers.ts) list these mistakes. Step 9 fails its test if you forget it. [sessions.test.ts](packages/auth/tests/sessions.test.ts) fails each database step in turn, and expects one error in the logs with the action's name.

**Check yourself:**

- **The rule in step 2.** `options: null` compiles too, and only the tests from step 7 can notice.
- **The order of arguments.** TypeScript can't tell two strings apart.
- **The right handler.** Another one with compatible types compiles too. If `issue_two_factor_verification_email_code` and `issue_two_factor_verification_phone_code` call each other's, only tests such as [two_factor.test.ts](packages/auth/tests/two_factor.test.ts) notice. So test what the action does, not only that it succeeds.
- **[Errors that it never returns.](#changing-the-errors-of-an-action)**
- **Whether it needs its own rate limit.** This one only has the limit for all requests from an IP address. The guide [lists them](apps/docs/content/docs/production/rate-limits.mdx).

## Adding a flow

A flow is a change that takes several actions. Signing out other devices is one, in [session_deletion.ts](packages/auth/src/session_deletion.ts) and [session_deletion_actions.ts](packages/auth/src/session_deletion_actions.ts). It has `start_session_deletion`, `verify_session_deletion_user_password`, `confirm_session_deletion` and `cancel_session_deletion`. Follow [the steps above](#adding-an-action) for each action, and these for the flow:

1. **Name it.** Add `session_deletion` to `VerifyingAction`, and use `sessionDeletionSessionToken` in the values of its actions. TypeScript then asks for the cookie's name in `sessionTokenCookieNames`, its key in `verifyingActionSessionTokenKeys`, a `cancel_session_deletion` action, and the names it's saved under in `userActions` in [verification.ts](packages/auth/src/verification.ts). This flow has two of those: `session_deletion` for one device and `other_sessions_deletion` for all others.
2. **Start it.** `createSessionDeletionSession` saves a `verification` that belongs to the user and their session. Its `targetId` is the session to end. If the app has identity checks, an `identity_verification` whose `targetId` is the first record is saved with it. `insertUserChange` saves both or neither, and returns the IDs and secrets for the cookies.
3. **Check that it belongs to this session.** A valid token doesn't say who sent it. `validateActionSessionDeletionSession` checks both tokens, and returns `session_mismatch` if the `sessionId` of the flow isn't the current session. Verifying the password, confirming and cancelling all start with it.
4. **Confirm it's them.** The shared identity check marks the flow as verified by itself. Only a password without a second step needs its own action, `verify_session_deletion_user_password`. It ends with `setUserIdentityVerified`, which also deletes the flow's own `identity_verification` and handles [its cookie](#cookies).
5. **Finish it.** `completeSessionDeletion` is one transaction. Every change in it checks again that the verification exists and is verified, and the last one deletes it, so it works once. It also ends what the signed-out devices had started, and requests from other devices to sign out the same one.
6. **Cancel it.** Before the identity check, `cancel_session_deletion` returns `identity_not_verified` if the app has those checks, and `cancel_identity_verification` ends both.
7. **Let it expire.** It lasts an hour. `getSessionDeletionSession` ignores it after that, and `cleanDatabase` deletes it.
8. **Expect a second tab.** Starting again replaces the cookie, but not the first record. So every action after the start takes the ID that the page showed. Verifying the password, confirming and cancelling take `sessionDeletionSessionId`, and the steps of the identity check take `identityVerificationSessionId`. You only declare the `sessionDeletionSessionToken` from step 1: the types replace it with the ID in the client's values and results, and `getSessionToken` in [routes.ts](packages/auth/src/routes.ts) compares the ID with the cookie. If the cookie has another one, the action returns `conflict` before the handler runs, so it doesn't read the database, count an attempt or change a cookie. Without an ID, the server answers 400. The ID isn't secret and proves nothing, so this doesn't replace the check in step 3.
9. **Add the function for its pages,** `validateRequestSessionDeletionSessionToken`, to [index.ts](packages/auth/src/index.ts), and export its type and error. It only checks the token of the flow, so each page also has to compare `sessionDeletionSession.sessionId` with `session.id`, as [confirm.tsx](examples/tanstack-start-d1/src/routes/sign-out-devices/confirm.tsx) does.

Something that belongs to a verification, such as a code, needs its `action` in `relatedVerificationActions` in [database_adapter.ts](packages/auth/src/database_adapter.ts). `createVerificationDeletionStep` then deletes it with its owner.

**You usually don't need to change the tables.** `verification` has columns for a target, an identifier, a secret and whether it's verified, and `action` takes any name. Only add an optional column if what you save fits none of them, and follow [Changing the tables](#changing-the-tables). `target_id` has no foreign key, so also delete the verification wherever its target can be deleted. For sessions, `createSessionVerificationsCondition` finds them.

### Cookies

A token in the `result` is saved in its cookie. By default, these are deleted:

| Result                                                   | Cookies that are deleted                                                                                                                                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Success                                                  | The ones in `ends.success`, but `sessionToken` only if the handler read it. Signing out another account doesn't, so the active one stays. Confirming and cancelling have `sessionDeletionSessionToken`. Verifying the password has none. |
| `invalid_session_token`                                  | Every one the handler read, without a rule.                                                                                                                                                                                              |
| `session_mismatch`, or another `invalid_…_session_token` | The same, except `sessionToken`.                                                                                                                                                                                                         |
| Any other error                                          | None, unless it's in `ends.error`. `confirm_passkey_deletion` has `last_signin_method` there, because its flow is over.                                                                                                                  |

`conflict` usually keeps the cookie, because it can belong to a newer request from another tab.

**Some actions also end a session whose ID the page didn't send.** Another tab may have replaced that cookie, so don't put it in `ends.success`, which never looks at what the cookie holds. Only delete it if it still belongs to what ended:

- **Verifying the password** ends the flow's identity check. In the same transaction, `setUserIdentityVerified` looks up whether `identityVerificationSessionToken` belongs to this flow, and only then deletes the cookie. If it belongs to a newer flow, that flow keeps its cookie and its identity check. If passwords are the only method, no flow has an identity check, so it always deletes a cookie that's left.
- **`cancel_identity_verification`** also ends the flow it was for, and **`cancel_two_factor_verification`** also ends the password reset it was for. `endPendingSession` in [cookies.ts](packages/auth/src/cookies.ts) compares the ID in the cookie with the one that ended, so a newer flow or reset keeps its cookie. For a sign-in, only `twoFactorVerificationSessionToken` is deleted.

`getActionSessionTokens` in [cookies.ts](packages/auth/src/cookies.ts) has two exceptions to the table:

- **With account switching, no error deletes the active `sessionToken`,** neither `invalid_session_token` nor a rule in `ends.error`, such as `conflict` for `sign_out`. The user may have switched since the request was sent, and a late response can't undo that. Only the session in the request ends on this device. "a slow response doesn't change the account back" in [account_switching.test.ts](packages/auth/tests/account_switching.test.ts) tests this for `invalid_session_token`.
- **Without identity checks, successfully cancelling a `VerifyingAction` also deletes `identityVerificationSessionToken`,** which isn't in `ends.success`. That's when passwords are the only sign-in method and `password.twoFactor` is left out. The cookie can be left from before the others were turned off. Cancelling a sign-up or a password reset keeps it. [identity_verification_cancellation.test.ts](packages/auth/tests/identity_verification_cancellation.test.ts) tests both.

An empty list compiles, so test each rule. Check that the cookie is there first, that it's gone afterwards, and that the others and the session stay, apart from these exceptions. `cancel_oauth_account_disconnection` in [oauth_accounts.test.ts](packages/auth/tests/oauth_accounts.test.ts) does this for a success, and `confirm_passkey_deletion` in [oauth_only.test.ts](packages/auth/tests/oauth_only.test.ts) for an error.

### Testing a flow

[session_deletion.test.ts](packages/auth/tests/session_deletion.test.ts) has a test for each step above, on several databases. "only counts for the session that started, and the flow it was for" gives the cookie of one session to another session of the same user, and expects `session_mismatch`. Also add the flow to these:

- **[helpers/every_flow.ts](packages/auth/tests/helpers/every_flow.ts):** `startEveryFlow`, which fails without the flow's cookie.
- **[sessions.test.ts](packages/auth/tests/sessions.test.ts):** `flows`, which TypeScript asks for, and `lastActions`, which nothing asks for.
- **[identity_verification_cancellation.test.ts](packages/auth/tests/identity_verification_cancellation.test.ts):** `starts`, which TypeScript asks for, and `passwordFlows` if a password is enough.
- **[helpers/databases.ts](packages/auth/tests/helpers/databases.ts):** `operations`, which TypeScript asks for, and `accountOperations`, so the cleanup is tested.
- **[identity_verification.test.ts](packages/auth/tests/identity_verification.test.ts) and [user_password_verification.test.ts](packages/auth/tests/user_password_verification.test.ts):** their lists of flows. Nothing notices if it's missing.

`flows` in `sessions.test.ts` has the page function and error of each token. With it, the tests check what the function returns and refuses, what it reads, and its name in the logs. They fail if `auth` has a page function for a token that isn't in the list. [stale_pages.test.ts](packages/auth/tests/stale_pages.test.ts) sends each action a missing and an outdated ID by itself, but only tests the cookies of related sessions for some flows.

**Check yourself:** `setVerifyingActionTag` in [request_events.ts](packages/auth/src/request_events.ts) needs a branch for the flow, or the logs of identity checks don't have its ID. No test notices.

## Adding an option

`session.accountSwitching` turns on two actions and a value of a third.

1. **Choose the default** in `resolveSessionOptions` in [session.ts](packages/auth/src/session.ts). It's `false`. Describe the option in `SessionOptions`, and throw here if a value can't work.
2. **Turn on its actions.** Add it to `ActionOption` and to their entries in `actionRules`, and set it in `createSharedServer` in [server.ts](packages/auth/src/server.ts). The endpoint then refuses `switch_account` and `sign_out_all_accounts` without it.
3. **Check it wherever else the server behaves differently.** `getSignOutSessionId` in [routes.ts](packages/auth/src/routes.ts) refuses a `sessionId` without it, and [cookies.ts](packages/auth/src/cookies.ts) decides if the previous account stays signed in.
4. **Teach the client.** `AccountSwitching` in [client_types.ts](packages/auth/src/client_types.ts) is part of `Enabled`. It's off if the option is left out or `false`. If TypeScript can't know the value, it's on. `SignOutInput` does the same for `sessionId`.
5. **Check the methods of `auth`.** If one is useless without the option, add it to `Requirements` in [method_types.ts](packages/auth/src/method_types.ts), and test it in [typed_methods.ts](packages/auth/tests/helpers/typed_methods.ts). Account switching needs nothing here: `getDeviceSessions` returns the current account without it. A function that returns a flow's token follows the actions of that flow.
6. **Write the warning.** `optionRequirements` in [disabled_action.ts](packages/auth/src/disabled_action.ts) ends up in "it needs … in createAuth", so it says which value to set. If the option is also off while its method is, add it to `onlyNeedsMethod`.
7. **Refuse typos.** An option with its own settings goes in `NestedOption` in [client_types.ts](packages/auth/src/client_types.ts). Each one has a typo in [typed_misspelled_options.ts](packages/auth/tests/helpers/typed_misspelled_options.ts). `session` is already there. TypeScript then asks for the option in [option_checks.ts](packages/auth/src/option_checks.ts), which refuses unknown options and wrong values when the app starts. Say there if it's a `"switch"` or a `"function"`. If TypeScript refuses a setup that would start, or the other way around, test both in [option_checks.test.ts](packages/auth/tests/option_checks.test.ts).

If the option adds tables or columns, follow [Changing the tables](#changing-the-tables). This one doesn't.

Test the types and the server in each case:

| Option                       | Types, in [autocomplete.test.ts](packages/auth/tests/autocomplete.test.ts) | Server                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Left out                     | `byDefault`                                                                | "when it is off" in [account_switching.test.ts](packages/auth/tests/account_switching.test.ts), and the warnings in [action_rejections.test.ts](packages/auth/tests/action_rejections.test.ts) |
| `false`                      | `off`                                                                      | The same tests                                                                                                                                                                                 |
| `true`                       | `on`                                                                       | The rest of `account_switching.test.ts`, and [options.test.ts](packages/auth/tests/options.test.ts)                                                                                            |
| Only known when the app runs | `withFlag` and `widened`                                                   | "turning it on or off for an app in use" in `account_switching.test.ts`                                                                                                                        |

[declarations.test.ts](packages/auth/tests/declarations.test.ts) also checks that the types and the server agree. It sends every action to each setup in [typed_parity.ts](packages/auth/tests/helpers/typed_parity.ts), and compiles the same calls against the published types. `everything` has account switching on, and the others leave it out. Add your option to `everything`. `getCalls` in [client_parity.ts](packages/auth/tests/helpers/client_parity.ts) sends `start_signup`, `sign_in` and `start_password_reset` with an email address, a phone number and a username. If another action accepts any one of these, add it to `identifierActions` there, and add a new kind of identifier to `identifiers`. Every other action gets one call, from its `run` in [helpers/actions.ts](packages/auth/tests/helpers/actions.ts), so an optional value such as the `sessionId` of `sign_out` needs its own tests.

**What is checked:** TypeScript asks for the value in `createSharedServer`, the text in `optionRequirements`, its name in the docs, and a typo for a new option with settings. The tests find a wrong default, a warning that doesn't help, and types that disagree with the server.

**Check yourself:** step 3. TypeScript doesn't know where the option matters, and each place needs a test with the option on and off.

## Updating the docs and examples

**Never edit the generated files.** Git ignores them. [generate.ts](apps/docs/scripts/generate.ts) writes the pages about each action, the server functions, the errors and the tables in `apps/docs/content/docs/reference`, and everything in `src/generated` and `public/examples`. It reads the types, `actionRules`, the hints, the schema, the D1 example, and the flows and messages below. It stops if an action has no hint, no flow or no message for an error, or if a function of `auth` has no note.

Everything else is written by hand:

| What                                              | Where                                                                                                                                 | What notices if you forget it                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Guides, and the tables of options and rate limits | [content/docs](apps/docs/content/docs)                                                                                                | Only broken links, when the docs are built                          |
| Order and labels of the actions                   | `flows` and `stepLabels` in [flows.ts](apps/docs/src/lib/flows.ts)                                                                    | The generator, and [config.test.ts](apps/docs/tests/config.test.ts) |
| Messages in the docs                              | [messages.ts](apps/docs/src/lib/messages.ts)                                                                                          | TypeScript and the generator                                        |
| Name of an option in the reference                | `optionNames` in [generate.ts](apps/docs/scripts/generate.ts)                                                                         | TypeScript                                                          |
| Configurator                                      | [config.ts](apps/docs/src/lib/config.ts) for the code, and [configurator.tsx](apps/docs/src/components/configurator.tsx) for the form | Nothing for a new option. Add it to the setups in `config.test.ts`. |
| Sample values in the walkthroughs                 | `samples` in [walkthrough.tsx](apps/docs/src/components/walkthrough.tsx)                                                              | Nothing. It shows "example".                                        |
| Demo pages                                        | `src/routes` in all three [examples](#changing-the-examples)                                                                          | Only a difference between the three                                 |
| Messages in the demo                              | `src/lib/messages.ts` in all three                                                                                                    | Nothing. It shows a general error.                                  |
| Pages after an identity check                     | `src/lib/identity.ts` in all three                                                                                                    | Nothing                                                             |

To check a change, run the tests that are about it, and then the docs. The docs have to be built before `typecheck` works:

```bash
pnpm --filter @auth-ts/auth typecheck
pnpm --filter @auth-ts/auth test username options action_rejections autocomplete declarations sessions pilcrow
pnpm --filter docs build
pnpm --filter docs typecheck
pnpm --filter docs test
```

Replace `username` with your own test, such as `session_deletion` or `account_switching`. For a flow, add `identity_verification` and `stale_pages`. If you only want to see the new reference pages, run `pnpm --filter docs generate`.

Before you open a pull request, run `pnpm lint`, `pnpm typecheck` and `pnpm test`. Add a changeset with `pnpm changeset` if apps will notice the change.

## Adding a database adapter

Import the adapter types and helpers from `@auth-ts/auth/adapters`. The rules are in `packages/auth/src/database_adapter.ts` and in [Without SQL](apps/docs/content/docs/database.mdx#without-sql). `packages/auth/src/adapters/mongodb.ts` is a complete one. Every adapter implements that one `DatabaseAdapter`. Export a function that takes the connection first and the settings second, and check both there. If yours imports a driver, give it its own path in `exports` and make the driver an optional peer dependency, so other apps don't need it. These tests run on every database, from `packages/auth/tests`:

1. **Create a `TestDatabase`** in `helpers`, like `mongo_database.ts` does. Without SQL, `createDocumentTestDatabase` makes one from your adapter. Each test needs an empty database.
2. **Add it to `cases`** in `database_adapter.test.ts`. That runs `testAdapter`, which has every method and rule.
3. **Add it to `referenceCases`** there too, for `testReferences`, if the database or your adapter checks references. These tests read `schema.ts`, so they also notice a missing default or reference.
4. **Add it to `documentDatabases`** in `databases.test.ts`, or to `databases` if it uses SQL. This runs whole flows, such as signing up and deleting an account.

Then run them with its name:

```bash
pnpm --filter @auth-ts/auth exec vitest run database_adapter databases -t "MongoDB"
```

If your database can make IDs, or has another type for them, also add it to `generated_ids.test.ts`, for `testIds`. See [Generating IDs](#generating-ids).

For an adapter that stays in your own app, copy it into a clone of this repository and write one file next to the others, such as `my_adapter.test.ts`:

```ts
import type { IdOption } from "../src/ids"
import { testAdapter } from "./helpers/adapter_tests"
import { createDocumentTestDatabase } from "./helpers/databases"
import { createText, testIds } from "./helpers/id_tests"
import { createMyAdapter } from "./helpers/my_adapter"

const open = async (id?: IdOption) => {
  const { adapter, close } = await createMyAdapter({ id })
  return createDocumentTestDatabase(adapter, close)
}

testAdapter(() => open())
testIds(open, "text", createText)
```

They don't prove what happens between several connections. Write your own tests for that on a real server, such as those in `mongo_database.test.ts` and `postgres_server.test.ts`:

- Two requests write the same record, or use the last attempt of a limit.
- A session is created while its user is deleted.
- A cleanup finds a record that another transaction is writing, or stops halfway.
- The primary changes while requests are saved, with more than one member.
- Queries use an index.

### Testing on a Postgres server

Most tests on Postgres use PGlite, which has one connection. `postgres_server.test.ts` has the ones that need several, such as two requests with the same code. It's skipped unless you set `AUTH_POSTGRES_URL`, and a `postgres` job runs it on every pull request. The user has to be able to create databases. Each test makes one of its own and removes it again, and never changes any other:

```bash
docker run --rm --detach --name auth-postgres --env POSTGRES_HOST_AUTH_METHOD=trust \
  --publish 127.0.0.1:5432:5432 postgres:18
AUTH_POSTGRES_URL=postgresql://postgres@127.0.0.1:5432/postgres \
  pnpm --filter @auth-ts/auth test postgres_server
```

## Generating IDs

Most IDs are known before a record is saved. With `"integer"`, and `"uuid"` on Postgres, the database makes them, so `createId` in [ids.ts](packages/auth/src/ids.ts) returns `null`. Code that saves a record with an ID has to work both ways:

- **Pass `createIdValues(id)` in `values`,** and ask for the ID with `createIdResult(id)` or `result: "id"`. If the ID was known, that costs nothing more.
- **Don't look for the record by its ID in the same transaction.** Use something else that is unique, such as the hash of its secret, together with every condition that the insert had.
- **Use `inserted` only right after the insert,** when nothing else can find the record. A sign-up with a provider that sends no email address needs it, because the user has nothing unique yet. It returns nothing if that insert saved nothing, even if an earlier one did.
- **Send IDs to the browser as strings,** and put them in tokens with `encodeId`.

Every test also passes with other IDs. Set `AUTH_TEST_ID` to `integer` or `uuid` to run them, and leave out `sign_in` for all of them:

```bash
AUTH_TEST_ID=integer pnpm --filter @auth-ts/auth test sign_in
```

MongoDB and SurrealDB have nothing that counts up, so they keep random strings with `integer`. To keep a test working with every type:

- **Name the records it writes itself** with `toNamedId("a", storage)`, or use `nameIds` for a whole adapter. Call `acceptOwnIds()` first, because Postgres refuses an integer that it didn't make.
- **Use `encodeId` and `decodeId`** for an ID in a cookie or token. A UUID looks different there.
- **Pass `id: {}`** if the test is about random strings.

`generated_ids_signin.test.ts` and `generated_ids_accounts.test.ts` list the files that always run with integers too. Add yours if it covers a new flow.

### Testing generated IDs on a hosted D1

`oauth_signup_ids.test.ts` runs the library's own statements for that sign-up on a local Cloudflare D1. The four statements are in its snapshot. If you change one, also run them on a hosted database, because Cloudflare may use another version of SQLite there. It needs an empty D1 that you only made for this, and never the one of the demo:

1. **Create a database** and a `wrangler.jsonc` outside this repository, with its ID and `remote: true`. If you have several Cloudflare accounts, also add its `account_id`:

   ```json
   {
     "name": "auth-ts-ids",
     "compatibility_date": "2026-12-01",
     "d1_databases": [
       { "binding": "DB", "database_name": "auth-ts-ids", "database_id": "...", "remote": true }
     ]
   }
   ```

2. **Install `wrangler` next to it** and sign in.
3. **Run the test** with the paths of both:

   ```bash
   AUTH_D1_CONFIG=/path/to/wrangler.jsonc AUTH_D1_WRANGLER=/path/to/node_modules/wrangler \
     pnpm --filter @auth-ts/auth exec vitest run oauth_signup_ids -t "hosted" --testTimeout 60000
   ```

4. **Delete the database.** The test only starts if it's empty, and drops the tables it made.

It prints what each of the four statements read and wrote, and which server ran it.

## Testing upgrades between releases

**None of this exists yet.** It starts when the first version of `@auth-ts/auth` is on npm. Until then there's no published schema to upgrade from.

From then on, tests have to prove that an app can update from a published version without losing data. What we have today doesn't do that:

- **The `option_migrations` tests** create both the old and new tables with the current code. They can't notice a change between two releases. Their rows are placeholders, so nobody can sign in with them.
- **The examples and the demo** start again when the tables change. An emptied database says nothing about an upgrade.

### After the first release

Save a baseline of the published version before you change the tables or how anything is saved. Create it with the package from npm, not with `main`, and commit:

- **The version,** its npm integrity hash, the versions of Drizzle and drizzle-kit, and the commands you ran, so anyone can create it again.
- **The config** in `auth.ts`: one with every option, and a small one with only email addresses and passwords. Include default names, and `plural` with `camelCase`.
- **What it generated:** `auth-schema.ts`, the output of `generate --sql`, and the migrations with their `snapshot.json` files.
- **The data,** saved by that version through its own actions, with the made-up passwords, tokens and keys needed to use it. Never copy it from a real database or the demo.

Do the same for every version after it. If one has the same tables and saves everything in the same way, only add its version number to the last baseline.

The saved files and data of a baseline never change. Don't generate it again with newer code, and don't import `src/schema.ts` or anything else current to create the old tables or rows. `pnpm update-examples` must not touch it.

### What to test

Start from each baseline we support and update straight to the current code, including from older versions that skip releases. Cover the same databases as the `option_migrations` tests: SQLite, D1 and Postgres, with each supported version of Drizzle. Use a new database for each test and delete it afterwards.

1. **Create the old database** from the baseline's own SQL, and add its data. It needs several users who sign in in different ways. As far as the config allows, they have:
   - email addresses, phone numbers and usernames
   - passwords, passkeys, connected accounts, two-step methods and recovery codes
   - sessions, pending operations and remembered devices
   - empty optional columns
2. **Add the app's own tables,** with rows that refer to users, sessions and other auth.ts tables, some with `ON DELETE CASCADE` and some with `SET NULL`. Keep foreign keys on.
3. **Update as [the docs](apps/docs/content/docs/database.mdx) say:** `auth-ts generate` with the same config, next to the old `auth-schema.ts` and migrations, then `drizzle-kit generate`, then apply it. Test `drizzle-kit push` where the docs allow it. For apps without Drizzle, run the SQL we tell them to add.
4. **Compare everything:**
   - `generate` didn't need `--allow-removal`. It only compares with the old `auth-schema.ts`, so also check that the SQL drops nothing.
   - Every row is still there with the same values, in our tables and the app's. Compare the values, not only the number of rows.
   - Every reference still points to the same row.
   - The tables, indexes and foreign keys are the same as in a new app.
5. **Use it with the current code.** Old sessions still work. People can sign in with their old password, passkey, connected account, second step and recovery code, and pending operations can be finished. Set the clock to when the data was saved, or it will have expired.

If a release changes or removes saved data on purpose, list exactly what in the test, and tell users in the changeset. Anything else that is missing or different fails.

### Before each release

Put these tests in `packages/auth/tests`. The required `check` on pull requests runs them there, and so does the Release workflow before it publishes.

- Don't publish a second version until they exist and every published version has a baseline.
- If one fails, fix the schema or the upgrade steps. Don't edit the baseline, skip the test or accept the loss.
- When you add an option, table or column, add it to the data of the next baseline.
- When a new version of Drizzle or another database is supported, add it here too.

We haven't decided how long to support updating from old versions. Until a maintainer does and writes it down here, keep and test every baseline.

## Deploying

Merging to `main` deploys https://authts.dev and https://demo.authts.dev through external deployment hooks outside `.github/workflows/`.

The demo runs the D1 example with its own database, `auth-ts-demo`. If the migration in `examples/tanstack-start-d1/migrations` was replaced, drop every table in that database right before you merge, including `d1_migrations`. The deploy fails otherwise.

## Changing the errors of an action

`Actions` in `packages/auth/src/action_definitions.ts` lists the errors that each action can return. TypeScript refuses one that isn't in the list, but nothing notices when one in the list is never returned. After you add an error to the list, or remove a `return` of one, check each action you changed:

1. **Delete the error** from that action in `Actions`, and run `pnpm --filter @auth-ts/auth typecheck`.
2. **Look for a type error in `src`,** outside `action_definitions.ts`. If there is none, the action never returns it, so leave it out.
3. **If there is one,** follow it to the `return` and check that this action can get there. A function that several actions share can declare more than one of them gets.
4. **Put it back** if it can.

A test run can't answer this. Some errors, such as many of the `conflict` ones, need two requests at the same time, so an error that no test returns can still be right. We don't check this in CI, because it takes a compile for each of the 800 or so errors, and step 3 needs a person.

## Counting database work

After you change how something is saved, compare this with `main`:

```bash
pnpm --filter @auth-ts/auth benchmark
```

It runs the common steps on a local Cloudflare D1, and shows the round trips, statements, and rows read and written of each. There is a table for the default IDs, integers and UUIDs. With integers, every insert also reads the table in which SQLite keeps the last ones. It doesn't measure time.

After you change the cleanup, run this on a computer that isn't busy:

```bash
pnpm --filter @auth-ts/auth benchmark:cleanup
```

It fills a local Cloudflare D1 with made-up records, and compares the batches with the same cleanup in one transaction. For few, spread out and many expired records, it shows the calls, the rows read and written, the slowest call, the total time, and how long other requests waited. It fails if the two leave different records. Set `AUTH_BENCHMARK_SESSIONS` to another size than 200,000, and `AUTH_BENCHMARK_REPEATS` to another number of runs than 2.

## Supported TypeScript versions

Apps can use TypeScript 5.4 or newer. Older versions don't have `NoInfer`, which our declarations use. TypeScript doesn't publish a list of the versions it supports, so this doesn't follow one.

`packages/auth/tests/typescript/versions.ts` installs the packed package in an empty app with each version. It writes the declarations of that app, then compiles code that only has those, with `exactOptionalPropertyTypes` on and off. The app is in `tests/helpers/consumer_app.ts`. `declarations.test.ts` uses the same one with the version in our `package.json`.

- **Pull requests** test 5.4, 5.9, 6.0 and the version we use.
- **Every week and before each release,** the TypeScript workflow tests the last patch of every version from 5.4. It asks npm for the list, so new ones are included. The nightly build runs every week too, but can't fail the workflow.

To run it yourself:

```bash
pnpm --filter @auth-ts/auth build
pnpm --filter @auth-ts/auth pack --out /tmp/auth.tgz
AUTH_PACKAGE=/tmp/auth.tgz TYPESCRIPT_VERSIONS="5.4 pinned" pnpm --filter @auth-ts/auth test:typescript
```

Leave `TYPESCRIPT_VERSIONS` out for every version, or use `next` for the nightly build.

When you change types:

- **Put the call and the mistake on one line** after `@ts-expect-error`, with `// oxfmt-ignore` if it's too long. Before version 7, TypeScript reports some errors at the call and not at the property.
- **Don't let an interface or `keyof` of ours end up in the declarations of an app.** They can only name what the package exports.

To stop supporting a version, change `oldest` in `versions.ts`, the oldest one in `ci.yml`, this section, the README and the installation guide, and say so in a changeset.

## Supported Node versions

Every pull request runs all tests on Node 26, and a `compatibility` job for 24.6.0 and the latest 24. 24.6.0 is the oldest version that the package allows, because it was the first one with ML-DSA in `node:crypto`:

- It packs the package once, installs that file in an empty app on each of them and 26, generates a schema and signs a user up and in.
- It runs the tests that depend on Node most on both: password hashing, passkeys, TOTP, encryption and session JWTs. Add a file to that list in `.github/workflows/ci.yml` if it covers code that uses `node:crypto`, WebAssembly or anything else that differs between versions.

A `mongodb` job runs the MongoDB tests on the oldest driver and the oldest server that the package allows. A `postgres` job runs [the tests that need a real server](#testing-on-a-postgres-server).

The Release workflow runs all of the library's tests on 24.6.0, 24 and 26, and publishes nothing unless they pass on each. A change can therefore pass a pull request and still fail on 24.6.0 or 24 there.

To use the packed package yourself, pack it on Node 26:

```bash
pnpm --filter @auth-ts/auth build
pnpm --filter @auth-ts/auth pack --out /tmp/auth.tgz
```

Then switch to the version you want to test:

```bash
packages/auth/tests/package/run.sh /tmp/auth.tgz
```
