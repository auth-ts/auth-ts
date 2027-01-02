"use client"

import { useState } from "react"
import { authClient } from "@/lib/auth-client"
import { FieldForm } from "@/lib/field-form"

export default function SignUpPage() {
  const [signupSessionId, setSignupSessionId] = useState<string>()

  if (signupSessionId === undefined) {
    return (
      <>
        <h1>Create an account</h1>
        <FieldForm
          key="email"
          label="Email address"
          button="Continue"
          type="email"
          autoComplete="email"
          onSubmit={async (emailAddress) => {
            const result = await authClient.sendAction("start_signup", { emailAddress })
            if (!result.ok) return result.errorCode

            setSignupSessionId(result.values.signupSessionId)
          }}
        />
        <p>
          Have an account? <a href="/sign-in">Sign in</a>
        </p>
      </>
    )
  }

  return (
    <>
      <h1>Verify your email address</h1>
      <FieldForm
        key="email-code"
        label="The 8 digits we sent by email"
        button="Create account"
        inputMode="numeric"
        autoComplete="one-time-code"
        onSubmit={async (code) => {
          const verifyResult = await authClient.sendAction(
            "verify_signup_email_address_verification_code",
            { signupSessionId, verificationCode: code.replace(/[\s-]/g, "") }
          )

          // If only the last step failed before, this is already verified. Go on with that step.
          if (!verifyResult.ok && verifyResult.errorCode !== "email_address_already_verified") {
            return verifyResult.errorCode
          }

          const result = await authClient.sendAction("complete_code_signup", {
            signupSessionId
          })

          if (!result.ok) return result.errorCode

          window.location.href = "/account"
        }}
      />
    </>
  )
}
