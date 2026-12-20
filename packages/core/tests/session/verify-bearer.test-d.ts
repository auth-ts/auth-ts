import { expectTypeOf, it } from "vitest"
import type { Caller, verifyBearer } from "../../src/session/authenticate"

it("gives a reason only when there is no caller", () => {
  expectTypeOf<Awaited<ReturnType<typeof verifyBearer>>>().toEqualTypeOf<
    | { caller: Caller }
    | { caller: null; reason: "missing" | "expired" | "invalid" }
  >()
})
