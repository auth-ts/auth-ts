import type { PageResult } from "@auth-ts/auth";
import { redirect } from "@tanstack/react-router";
import { appendResponseHeader } from "@tanstack/react-start/server";

export function resolvePage<T>(result: PageResult<T>): T {
  for (const cookie of result.cookies) {
    appendResponseHeader("Set-Cookie", cookie);
  }
  if ("redirect" in result) {
    throw redirect({ href: result.redirect });
  }
  return result.data;
}
