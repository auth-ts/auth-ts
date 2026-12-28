import { defaultParseSearch, defaultStringifySearch } from "@tanstack/react-router"
import { expect, test } from "vitest"
import { parsePasswordResetCode } from "../../../examples/tanstack-start-d1/src/lib/base"
import {
  getErrorMessage,
  getResetCodeErrorMessage
} from "../../../examples/tanstack-start-d1/src/lib/messages"
import { validateTwoFactorMethodSearch } from "../../../examples/tanstack-start-d1/src/lib/two-factor"

test("one reset form handles both code formats without the destination", () => {
  expect(parsePasswordResetCode("001-234")).toEqual({ phoneCode: "001234" })
  expect(parsePasswordResetCode("abcd ef-23")).toEqual({ emailCode: "ABCDEF23" })
  expect(parsePasswordResetCode("23456789")).toEqual({ emailCode: "23456789" })

  for (const value of ["", "abcdef", "1234567", "abcdefgh9"]) {
    expect(parsePasswordResetCode(value)).toBeNull()
  }
})

test("reset code errors do not reveal the delivery channel", () => {
  for (const error of [
    "email_code_not_issued",
    "phone_code_not_issued",
    "incorrect_email_code",
    "incorrect_phone_code",
    "incorrect_verification_code"
  ]) {
    expect(getResetCodeErrorMessage(error), error).toBe("Incorrect or expired code.")
  }

  expect(getResetCodeErrorMessage("rate_limited")).toBe(getErrorMessage("rate_limited"))
})

test("switching methods and reloading preserves only the form choices", () => {
  const reload = (values: Record<string, unknown>) =>
    validateTwoFactorMethodSearch(defaultParseSearch(defaultStringifySearch(values)))

  const email = reload({ method: "email_code", emailRequested: true })
  expect(email).toEqual({ method: "email_code", emailRequested: true })
  const text = reload({ ...email, method: "phone_code", textRequested: true })
  expect(text).toEqual({ method: "phone_code", emailRequested: true, textRequested: true })

  expect(reload({ ...text, method: "email_code", emailRequested: undefined })).toEqual({
    method: "email_code",
    textRequested: true
  })

  expect(
    reload({ method: "other", emailRequested: "untrusted", textRequested: 1, code: "123456" })
  ).toEqual({})
})
