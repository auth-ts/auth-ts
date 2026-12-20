import { redirect } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { auth } from "./auth"

export const getEmailEnabled = createServerFn().handler(
  () => "email" in auth.config
)

export async function requireEmail() {
  if (!(await getEmailEnabled())) throw redirect({ to: "/login" })
}
