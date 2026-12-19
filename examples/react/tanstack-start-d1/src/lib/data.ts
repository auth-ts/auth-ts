import { createMiddleware, createServerFn } from "@tanstack/react-start"
import { getRequestHeader } from "@tanstack/react-start/server"
import { and, asc, desc, eq, gt, ne } from "drizzle-orm"
import { db } from "../db/db"
import { identities, passkeys, sessions, todos, users } from "../db/schema"
import { auth } from "./auth"
import { authClient } from "./auth-client"

export class AuthRequiredError extends Error {}

const authenticated = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const token = await authClient.getToken()
    if (!token) throw new AuthRequiredError("Sign in first.")

    return next({ headers: { authorization: `Bearer ${token}` } })
  })
  .server(async ({ next }) => {
    const token = getRequestHeader("authorization")?.replace(/^Bearer /, "")
    const claims = token ? await auth.verifyToken(token) : null
    if (!claims?.sub) throw new Error("Unauthorized")

    return next({ context: { userId: claims.sub } })
  })

const text = (value: unknown) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Expected text")
  }

  return value.trim()
}

export const getUser = createServerFn()
  .middleware([authenticated])
  .handler(async ({ context }) => {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, context.userId))

    return user ?? null
  })

export const updateName = createServerFn({ method: "POST" })
  .middleware([authenticated])
  .validator((name: string) => text(name))
  .handler(async ({ context, data }) => {
    await db
      .update(users)
      .set({ name: data })
      .where(eq(users.id, context.userId))
  })

export const listPasskeys = createServerFn()
  .middleware([authenticated])
  .handler(({ context }) =>
    db
      .select({ id: passkeys.id, name: passkeys.name })
      .from(passkeys)
      .where(eq(passkeys.userId, context.userId))
      .orderBy(asc(passkeys.createdAt))
  )

export const listIdentities = createServerFn()
  .middleware([authenticated])
  .handler(({ context }) =>
    db
      .select({
        id: identities.id,
        provider: identities.provider,
        label: identities.label
      })
      .from(identities)
      .where(eq(identities.userId, context.userId))
      .orderBy(asc(identities.provider))
  )

export const disconnectIdentity = createServerFn({ method: "POST" })
  .middleware([authenticated])
  .validator((id: string) => text(id))
  .handler(async ({ context, data }) => {
    await db
      .delete(identities)
      .where(
        and(
          eq(identities.id, data),
          eq(identities.userId, context.userId),
          ne(identities.provider, "password")
        )
      )
  })

export const listSessions = createServerFn()
  .middleware([authenticated])
  .handler(({ context }) =>
    db
      .select({
        id: sessions.id,
        userAgent: sessions.userAgent,
        ipAddress: sessions.ipAddress
      })
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, context.userId),
          // Core's default sliding session.ttl, 10d
          gt(
            sessions.updatedAt,
            new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
          )
        )
      )
      .orderBy(desc(sessions.createdAt))
  )

export const listTodos = createServerFn()
  .middleware([authenticated])
  .handler(({ context }) =>
    db
      .select()
      .from(todos)
      .where(eq(todos.userId, context.userId))
      .orderBy(desc(todos.createdAt))
  )

export const addTodo = createServerFn({ method: "POST" })
  .middleware([authenticated])
  .validator((title: string) => text(title))
  .handler(async ({ context, data }) => {
    await db.insert(todos).values({ userId: context.userId, title: data })
  })

export const setTodoCompleted = createServerFn({ method: "POST" })
  .middleware([authenticated])
  .validator((input: { id: string; completed: boolean }) => {
    if (typeof input?.completed !== "boolean") {
      throw new Error("Expected completed")
    }

    return { id: text(input.id), completed: input.completed }
  })
  .handler(async ({ context, data }) => {
    await db
      .update(todos)
      .set({ completed: data.completed })
      .where(and(eq(todos.id, data.id), eq(todos.userId, context.userId)))
  })

export const deleteTodo = createServerFn({ method: "POST" })
  .middleware([authenticated])
  .validator((id: string) => text(id))
  .handler(async ({ context, data }) => {
    await db
      .delete(todos)
      .where(and(eq(todos.id, data), eq(todos.userId, context.userId)))
  })
