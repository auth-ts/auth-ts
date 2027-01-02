"use client"

import { useState } from "react"
import { authClient } from "@/lib/auth-client"
import { FieldForm } from "@/lib/field-form"

export default function SignInPage() {
  return (
    <>
      <h1>Sign in</h1>
      <EmailCodeForm />
      <p>
        No account yet? <a href="/sign-up">Create one</a>
      </p>
    </>
  )
}

function EmailCodeForm() {
  const [emailCodeSigninSessionId, setEmailCodeSigninSessionId] = useState<string>()

  if (emailCodeSigninSessionId === undefined) {
    return (
      <FieldForm
        key="email"
        label="Email address"
        button="Send a code by email"
        type="email"
        autoComplete="email"
        onSubmit={async (emailAddress) => {
          const result = await authClient.sendAction("start_email_code_signin", { emailAddress })
          if (!result.ok) return result.errorCode

          setEmailCodeSigninSessionId(result.values.emailCodeSigninSessionId)
        }}
      />
    )
  }

  return (
    <FieldForm
      key="email-code"
      label="The 8 letters and digits we sent by email"
      button="Sign in"
      autoComplete="one-time-code"
      onSubmit={async (code) => {
        const result = await authClient.sendAction("verify_email_code_signin_email_code", {
          emailCodeSigninSessionId,
          emailCode: code.replace(/[\s-]/g, "").toUpperCase()
        })

        if (!result.ok) return result.errorCode

        window.location.href = "/account"
      }}
    />
  )
}
