# TanStack Start with MongoDB

The same app as the [D1](../tanstack-start-d1) and [Neon](../tanstack-start-neon) examples, on MongoDB. It runs on Cloudflare Workers and uses the [official driver](https://www.mongodb.com/docs/drivers/node/current/).

The adapter comes from `@auth-ts/auth/adapters/mongodb`. The rest is part of this app:

- `src/lib/mongodb-connection.ts` keeps the connection open in a Durable Object. A Worker can't use a connection again in another request, and a new one takes several round trips.
- `src/lib/database.ts` sends every query to it.
- `scripts/push.ts` creates the collections and indexes.

## Start MongoDB

The app needs MongoDB 7 or newer, and transactions, so it has to run as a replica set. One member is enough for development:

```bash
docker run --name auth-mongodb --detach --publish 127.0.0.1:27017:27017 mongo:8 --replSet rs0
```

```bash
docker exec auth-mongodb mongosh --quiet --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })'
```

If the second command can't connect, wait a few seconds and run it again.

### Atlas

You can use a [MongoDB Atlas](https://www.mongodb.com/docs/atlas/getting-started/) cluster instead. Its clusters are replica sets.

1. Create a database user that can read and write one database, such as `auth`.
2. Allow your IP address under **Network Access**. Workers have no fixed IP addresses, so a deployed app needs `0.0.0.0/0`. That lets anyone try to connect to every cluster in the Atlas project, so give the app its own project, and use a long random password.
3. Copy the connection string and add the database name before the `?`, such as `mongodb+srv://USER:PASSWORD@HOST/auth?retryWrites=true`. Without it, everything goes in `test`.

## Run it

Install and build from the root of the repository:

```bash
pnpm install
```

```bash
pnpm --filter @auth-ts/auth build
```

Then, in this folder:

```bash
cp .env.example .env
```

```bash
pnpm dev
```

Codes are printed in the terminal. `pnpm dev` runs `pnpm push` first, which only creates the collections and indexes that are missing. It never changes or deletes any data, so it's safe to run again. If you change an index, drop the old one yourself.

To run the built app, set `TOTP_ENCRYPTION_KEY` in `.env` to the output of `openssl rand -base64 32`. Then:

```bash
pnpm build
```

```bash
pnpm preview
```

## Deploy

Before you deploy, send real codes in `src/lib/auth.ts`. The example only prints them.

1. Put the values for production in `.env.deploy`, which git ignores. Remove the ones you don't use from `cloudflare.config.ts`.
2. Create the collections and indexes in that database:

   ```bash
   pnpm exec tsx --env-file=.env.deploy scripts/push.ts
   ```

3. Deploy the Worker with its secrets:

   ```bash
   pnpm run deploy --secrets-file .env.deploy
   ```

In that file, write a `$` as `%24` in the connection string and as `\$` in the other values. Add `--dry-run` to check the build without uploading it.

All requests share one Durable Object with 3 connections. If they have to wait for each other in a busy app, pick one of several names at random in `getByName`, such as `mongodb-1` to `mongodb-4`. A Durable Object starts near the first person who uses the app. If your database is far from them, pass a [`locationHint`](https://developers.cloudflare.com/durable-objects/reference/data-location/) for its region in `src/lib/database.ts`.
