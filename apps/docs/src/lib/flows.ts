import type { ActionName } from "@auth-ts/auth/client"

export const stepLabels: Partial<Record<ActionName, string>> = {
  start_email_address_update: "Start email change",
  set_email_address_update_new_email_address: "Enter the new address",
  verify_email_address_update_new_email_address_verification_code: "Verify the new address",
  verify_email_address_update_user_password: "Confirm your password",
  start_phone_number_update: "Start phone change",
  set_phone_number_update_new_phone_number: "Enter the new number",
  verify_phone_number_update_new_phone_number_verification_code: "Verify the new number",
  verify_phone_number_update_user_password: "Confirm your password",
  start_username_update: "Start username change",
  verify_username_update_user_password: "Confirm your password",
  set_username_update_new_username: "Save the new username",
  start_password_update: "Start password change",
  verify_password_update_user_password: "Check the current password",
  set_password_update_new_password: "Save the new password",
  start_passkey_registration: "Start registration",
  set_passkey_registration_passkey_webauthn_credential: "Create a passkey",
  set_passkey_registration_passkey_name: "Name the passkey",
  start_passkey_deletion: "Choose a passkey",
  confirm_passkey_deletion: "Delete the passkey",
  rename_passkey: "Save the new name",
  start_passkey_only_update: "Choose on or off",
  confirm_passkey_only_update: "Apply the change",
  start_recovery_code_generation: "Start generating codes",
  confirm_recovery_code_generation: "Show the new codes",
  start_account_recovery: "Use a recovery code",
  set_account_recovery_passkey_webauthn_credential: "Create a passkey",
  verify_account_recovery_passkey_webauthn_signature: "Check that it works",
  set_account_recovery_passkey_name: "Name it and sign in",
  start_oauth_account_connection: "Choose a provider",
  issue_oauth_account_connection_authorization_url: "Continue to the provider",
  start_oauth_account_disconnection: "Choose a connected account",
  confirm_oauth_account_disconnection: "Disconnect the account",
  start_auth_session_deletion: "Choose what to sign out",
  verify_auth_session_deletion_user_password: "Confirm your password",
  confirm_auth_session_deletion: "Sign out",
  verify_application_action_user_password: "Confirm your password",
  start_account_deletion: "Start account deletion",
  confirm_account_deletion: "Delete the account",
  verify_account_deletion_user_password: "Confirm your password",
  check_username_availability: "Check availability",
  set_username: "Save username",
  start_email_code_signin: "Send an email code",
  verify_email_code_signin_email_code: "Check the code and sign in",
  start_phone_code_signin: "Send a text message",
  verify_phone_code_signin_phone_code: "Check the code and sign in",
  start_password_reset: "Request a reset code",
  verify_password_reset_email_code: "Verify email code",
  verify_password_reset_phone_code: "Verify text code",
  set_password_reset_new_password: "Save new password",
  start_passkey_signin: "Request a challenge",
  verify_passkey_signin_webauthn_signature: "Verify the signed challenge",
  start_oauth_signin: "Redirect to the provider",
  sign_in: "Check password",
  sign_out: "End the session",
  sign_out_all_devices: "End all sessions",
  sign_out_all_accounts: "End the sessions in this browser",
  switch_account: "Make it the active account",
  start_signup: "Send a code",
  verify_signup_email_address_verification_code: "Verify email",
  verify_signup_phone_number_verification_code: "Verify phone",
  complete_signup_without_passkey_registration: "Create account",
  set_signup_password: "Set password",
  set_signup_passkey_webauthn_credential: "Create passkey",
  set_signup_passkey_name: "Name passkey",
  issue_identity_verification_email_code: "Send email",
  verify_identity_verification_email_code: "Confirm code",
  issue_identity_verification_phone_code: "Send text",
  verify_identity_verification_phone_code: "Confirm code",
  get_webauthn_credential_ids: "List credentials",
  verify_identity_verification_passkey_webauthn_signature: "Verify passkey",
  issue_identity_verification_oauth_authorization_url: "Confirm with provider",
  verify_identity_verification_user_password: "Confirm your password",
  verify_identity_verification_totp: "Enter the app’s code",
  verify_identity_verification_recovery_code: "Use a recovery code",
  start_two_factor_registration: "Start setting it up",
  issue_two_factor_registration_totp_key: "Show the QR code",
  verify_two_factor_registration_totp: "Check a code from the app",
  issue_two_factor_registration_email_code: "Send an email code",
  verify_two_factor_registration_email_code: "Check the email code",
  issue_two_factor_registration_phone_code: "Send a text",
  verify_two_factor_registration_phone_code: "Check the text code",
  start_two_factor_deletion: "Start turning it off",
  confirm_two_factor_deletion: "Turn it off",
  verify_two_factor_verification_totp: "Enter the app’s code",
  issue_two_factor_verification_email_code: "Send the second code",
  verify_two_factor_verification_email_code: "Check it and finish",
  issue_two_factor_verification_phone_code: "Send the second code",
  verify_two_factor_verification_phone_code: "Check it and finish",
  verify_two_factor_verification_recovery_code: "Use a recovery code"
}

export interface Flow {
  title: string
  // Each path is one possible journey, in order.
  paths: Record<string, ActionName[]>
  identifiers?: Record<
    string,
    | "emailAddress"
    | "phoneNumber"
    | "username"
    | "authSessionId"
    | "allOtherDevices"
    | "remove"
    | "forgetDevice"
  >
  related?: ActionName[]
  files: string[]
}

const signup = (channel: "email" | "phone"): Flow => {
  const email = channel === "email"

  const first: ActionName[] = [
    "start_signup",
    email
      ? "verify_signup_email_address_verification_code"
      : "verify_signup_phone_number_verification_code"
  ]

  return {
    title: email ? "Sign up by email" : "Sign up by phone",
    paths: {
      "Code only": [...first, "complete_signup_without_passkey_registration"],
      Password: [...first, "set_signup_password"],
      Passkey: [...first, "set_signup_passkey_webauthn_credential", "set_signup_passkey_name"]
    },
    related: [
      email
        ? "send_signup_email_address_verification_code"
        : "send_signup_phone_number_verification_code",
      "cancel_signup"
    ],
    files: [
      "sign-up/index",
      email ? "sign-up/verify-email-address" : "sign-up/verify-phone-number",
      "sign-up/set-password",
      "sign-up/register-passkey/index",
      "sign-up/register-passkey/set-passkey-name"
    ]
  }
}

const checks: Record<string, ActionName[]> = {
  "Email code": [
    "issue_identity_verification_email_code",
    "verify_identity_verification_email_code"
  ],
  "Text message": [
    "issue_identity_verification_phone_code",
    "verify_identity_verification_phone_code"
  ],
  Passkey: [
    "get_webauthn_credential_ids",
    "verify_identity_verification_passkey_webauthn_signature"
  ],
  OAuth: ["issue_identity_verification_oauth_authorization_url"]
}

// For accounts with two-step verification.
const twoStepChecks: Record<string, ActionName[]> = {
  "Two-step app": [
    "verify_identity_verification_user_password",
    "verify_identity_verification_totp"
  ],
  "Two-step email": ["verify_identity_verification_user_password", ...checks["Email code"]],
  "Two-step text": ["verify_identity_verification_user_password", ...checks["Text message"]],
  "Recovery code": [
    "verify_identity_verification_user_password",
    "verify_identity_verification_recovery_code"
  ]
}

const twoStepPaths = (start: ActionName, finish: ActionName[], prefix = ""): Flow["paths"] =>
  Object.fromEntries(
    Object.entries(twoStepChecks).map(([key, steps]) => [
      prefix + key,
      [start, ...steps, ...finish]
    ])
  )

function change(
  title: string,
  start: ActionName,
  finish: ActionName[],
  related: ActionName[],
  files: string[],
  password?: ActionName
): Flow {
  const paths: Flow["paths"] = {}
  for (const [key, steps] of Object.entries(checks)) paths[key] = [start, ...steps, ...finish]
  if (password) paths.Password = [start, password, ...finish]
  return {
    title,
    paths: { ...paths, ...twoStepPaths(start, finish) },
    related: ["cancel_identity_verification", ...related],
    files: ["account", "verify-identity/index", ...files]
  }
}

const emailReset: ActionName[] = [
  "start_password_reset",
  "verify_password_reset_email_code",
  "set_password_reset_new_password"
]

const phoneReset: ActionName[] = [
  "start_password_reset",
  "verify_password_reset_phone_code",
  "set_password_reset_new_password"
]

const signOutDevices = (title: string, identifier: "authSessionId" | "allOtherDevices"): Flow => {
  const flow = change(
    title,
    "start_auth_session_deletion",
    ["confirm_auth_session_deletion"],
    ["cancel_auth_session_deletion"],
    ["sign-out-devices/verify-password", "sign-out-devices/confirm"],
    "verify_auth_session_deletion_user_password"
  )

  return {
    ...flow,
    identifiers: Object.fromEntries(Object.keys(flow.paths).map((path) => [path, identifier]))
  }
}

const emailCheck = checks["Email code"]

const removePassword = twoStepPaths(
  "start_password_update",
  ["set_password_update_new_password"],
  "Password · "
)

const passkeyOnlyUpdate: ActionName[] = [
  "start_passkey_only_update",
  ...checks.Passkey,
  "confirm_passkey_only_update"
]

export const flows = {
  "sign-up/email": signup("email"),
  "sign-up/phone": signup("phone"),
  "sign-up/password": {
    title: "Sign up with a password",
    paths: {
      Email: [
        "start_signup",
        "verify_signup_email_address_verification_code",
        "set_signup_password"
      ],
      Phone: ["start_signup", "verify_signup_phone_number_verification_code", "set_signup_password"]
    },
    related: ["cancel_signup"],
    files: ["sign-up/set-password"]
  },
  "sign-up/passkey": {
    title: "Sign up with a passkey",
    paths: { Email: signup("email").paths.Passkey, Phone: signup("phone").paths.Passkey },
    related: ["cancel_signup"],
    files: ["sign-up/register-passkey/index", "sign-up/register-passkey/set-passkey-name"]
  },
  "sign-in/email": {
    title: "Email sign-in",
    paths: { Email: ["start_email_code_signin", "verify_email_code_signin_email_code"] },
    related: ["cancel_email_code_signin"],
    files: ["sign-in/index", "sign-in/verify-email-code"]
  },
  "sign-in/phone": {
    title: "Text message sign-in",
    paths: { Phone: ["start_phone_code_signin", "verify_phone_code_signin_phone_code"] },
    related: ["cancel_phone_code_signin"],
    files: ["sign-in/index", "sign-in/verify-phone-code"]
  },
  "sign-in/password": {
    title: "Password sign-in",
    paths: { Email: ["sign_in"], Phone: ["sign_in"], Username: ["sign_in"] },
    identifiers: { Username: "username" },
    files: ["sign-in/index"]
  },
  "sign-in/passkey": {
    title: "Passkey sign-in",
    paths: { Passkey: ["start_passkey_signin", "verify_passkey_signin_webauthn_signature"] },
    related: ["cancel_passkey_signin"],
    files: ["sign-in/index"]
  },
  "sign-in/oauth": {
    title: "OAuth sign-in",
    paths: { OAuth: ["start_oauth_signin"] },
    related: ["cancel_oauth_signin"],
    files: ["sign-in/index"]
  },
  "sign-in/two-factor": {
    title: "Second step after a password",
    paths: {
      "Authenticator app": ["sign_in", "verify_two_factor_verification_totp"],
      Email: [
        "sign_in",
        "issue_two_factor_verification_email_code",
        "verify_two_factor_verification_email_code"
      ],
      "Text message": [
        "sign_in",
        "issue_two_factor_verification_phone_code",
        "verify_two_factor_verification_phone_code"
      ],
      "Recovery code": ["sign_in", "verify_two_factor_verification_recovery_code"],
      "Password reset": [
        "start_password_reset",
        "verify_password_reset_email_code",
        "verify_two_factor_verification_totp",
        "set_password_reset_new_password"
      ]
    },
    related: ["cancel_two_factor_verification"],
    files: ["sign-in/index", "verify-two-factor/index", "verify-two-factor/recovery-code"]
  },
  "account/two-factor": {
    title: "Set up two-step verification",
    paths: {
      "Authenticator app": [
        "start_two_factor_registration",
        ...emailCheck,
        "issue_two_factor_registration_totp_key",
        "verify_two_factor_registration_totp"
      ],
      Email: [
        "start_two_factor_registration",
        ...emailCheck,
        "issue_two_factor_registration_email_code",
        "verify_two_factor_registration_email_code"
      ],
      "Text message": [
        "start_two_factor_registration",
        ...emailCheck,
        "issue_two_factor_registration_phone_code",
        "verify_two_factor_registration_phone_code"
      ],
      "Switch from email to app": [
        "start_two_factor_registration",
        ...twoStepChecks["Two-step email"],
        "issue_two_factor_registration_totp_key",
        "verify_two_factor_registration_totp"
      ],
      ...twoStepPaths("start_two_factor_deletion", ["confirm_two_factor_deletion"], "Turn off · ")
    },
    related: [
      "cancel_identity_verification",
      "cancel_two_factor_registration",
      "cancel_two_factor_deletion"
    ],
    files: [
      "account",
      "set-up-two-factor/index",
      "set-up-two-factor/verify-email-code",
      "set-up-two-factor/verify-phone-code",
      "turn-off-two-factor/confirm"
    ]
  },
  "account/username": {
    title: "Choose or change a username",
    paths: {
      "Check first": ["check_username_availability", "set_username"],
      "Save directly": ["set_username"],
      "Change it": [
        "start_username_update",
        "verify_username_update_user_password",
        "set_username_update_new_username"
      ],
      ...twoStepPaths("start_username_update", ["set_username_update_new_username"], "Change · ")
    },
    related: ["cancel_username_update"],
    files: [
      "set-username",
      "update-username/verify-password",
      "update-username/set-new-username",
      "account"
    ]
  },
  "account/remove": {
    title: "Remove a sign-in method",
    paths: {
      "Email address": [
        "start_email_address_update",
        ...emailCheck,
        "set_email_address_update_new_email_address"
      ],
      "Phone number": [
        "start_phone_number_update",
        ...emailCheck,
        "set_phone_number_update_new_phone_number"
      ],
      Username: ["start_username_update", ...emailCheck, "set_username_update_new_username"],
      Password: [
        "start_password_update",
        "verify_password_update_user_password",
        "set_password_update_new_password"
      ],
      ...removePassword
    },
    identifiers: {
      "Email address": "remove",
      "Phone number": "remove",
      Username: "remove",
      Password: "remove",
      ...Object.fromEntries(Object.keys(removePassword).map((path) => [path, "remove" as const]))
    },
    related: [
      "cancel_identity_verification",
      "cancel_email_address_update",
      "cancel_phone_number_update",
      "cancel_username_update",
      "cancel_password_update"
    ],
    files: [
      "account",
      "verify-identity/index",
      "update-email-address/set-new-email-address",
      "update-phone-number/set-new-phone-number",
      "update-username/set-new-username",
      "update-password/set-new-password"
    ]
  },
  "account/verify": {
    title: "Verify identity",
    paths: { ...checks, ...twoStepChecks },
    related: [
      "cancel_identity_verification",
      "revoke_identity_verification_email_code",
      "revoke_identity_verification_phone_code"
    ],
    files: [
      "verify-identity/index",
      "verify-identity/verify-email-code",
      "verify-identity/verify-phone-code",
      "verify-identity/verify-password",
      "verify-identity/verify-totp",
      "verify-identity/verify-recovery-code"
    ]
  },
  "account/application-actions": {
    title: "Confirm your own actions",
    paths: {
      ...checks,
      Password: ["verify_application_action_user_password"],
      ...twoStepChecks
    },
    related: ["cancel_application_action"],
    files: [
      "account",
      "verify-identity/index",
      "export-data/verify-password",
      "export-data/confirm"
    ]
  },
  "account/email": change(
    "Change an email address",
    "start_email_address_update",
    [
      "set_email_address_update_new_email_address",
      "verify_email_address_update_new_email_address_verification_code"
    ],
    [
      "send_email_address_update_new_email_address_verification_code",
      "cancel_email_address_update"
    ],
    [
      "update-email-address/verify-password",
      "update-email-address/set-new-email-address",
      "update-email-address/verify-new-email-address"
    ],
    "verify_email_address_update_user_password"
  ),
  "account/phone": change(
    "Change a phone number",
    "start_phone_number_update",
    [
      "set_phone_number_update_new_phone_number",
      "verify_phone_number_update_new_phone_number_verification_code"
    ],
    ["send_phone_number_update_new_phone_number_verification_code", "cancel_phone_number_update"],
    [
      "update-phone-number/verify-password",
      "update-phone-number/set-new-phone-number",
      "update-phone-number/verify-new-phone-number"
    ],
    "verify_phone_number_update_user_password"
  ),
  "account/password": {
    title: "Set or change a password",
    paths: {
      Change: [
        "start_password_update",
        "verify_password_update_user_password",
        "set_password_update_new_password"
      ],
      "Set a first one": [
        "start_password_update",
        ...emailCheck,
        "set_password_update_new_password"
      ],
      ...twoStepPaths("start_password_update", ["set_password_update_new_password"], "Change · ")
    },
    related: ["cancel_password_update", "sign_out_all_devices"],
    files: ["update-password/verify-password", "update-password/set-new-password"]
  },
  "account/reset": {
    title: "Reset a password",
    paths: {
      Email: emailReset,
      Phone: phoneReset,
      "Username → email": emailReset,
      "Username → SMS": phoneReset
    },
    identifiers: { "Username → email": "username", "Username → SMS": "username" },
    related: ["cancel_password_reset"],
    files: [
      "reset-password/index",
      "reset-password/verify-email-code",
      "reset-password/verify-phone-code",
      "reset-password/set-new-password"
    ]
  },
  "account/add-passkey": change(
    "Register a passkey",
    "start_passkey_registration",
    [
      "set_passkey_registration_passkey_webauthn_credential",
      "set_passkey_registration_passkey_name"
    ],
    ["cancel_passkey_registration", "get_webauthn_credential_ids"],
    ["register-passkey/create-passkey", "register-passkey/set-passkey-name"]
  ),
  "account/delete-passkey": change(
    "Delete a passkey",
    "start_passkey_deletion",
    ["confirm_passkey_deletion"],
    ["cancel_passkey_deletion"],
    ["delete-passkey/confirm"]
  ),
  "account/rename-passkey": {
    title: "Rename a passkey",
    paths: { Rename: ["rename_passkey"] },
    files: ["rename-passkey/$passkeyId", "account"]
  },
  "account/recovery-codes": change(
    "Generate recovery codes",
    "start_recovery_code_generation",
    ["confirm_recovery_code_generation"],
    ["cancel_recovery_code_generation"],
    ["recovery-codes/generate"]
  ),
  "account/passkey-only": {
    title: "Allow only passkeys",
    paths: { "Turn on or off": passkeyOnlyUpdate },
    related: ["cancel_identity_verification", "cancel_passkey_only_update"],
    files: ["account", "verify-identity/index", "passkey-only/confirm"]
  },
  "account/recover": {
    title: "Recover an account",
    paths: {
      "Recovery code": [
        "start_account_recovery",
        "set_account_recovery_passkey_webauthn_credential",
        "verify_account_recovery_passkey_webauthn_signature",
        "set_account_recovery_passkey_name"
      ]
    },
    related: ["cancel_account_recovery"],
    files: [
      "recover-account/index",
      "recover-account/register-passkey",
      "recover-account/set-passkey-name"
    ]
  },
  "account/connect": change(
    "Connect an account",
    "start_oauth_account_connection",
    ["issue_oauth_account_connection_authorization_url"],
    ["cancel_oauth_account_connection"],
    ["connect-account/confirm"]
  ),
  "account/disconnect": change(
    "Disconnect an account",
    "start_oauth_account_disconnection",
    ["confirm_oauth_account_disconnection"],
    ["cancel_oauth_account_disconnection"],
    ["disconnect-account/confirm"]
  ),
  "account/delete": change(
    "Delete an account",
    "start_account_deletion",
    ["confirm_account_deletion"],
    ["cancel_account_deletion"],
    ["delete-account/verify-password", "delete-account/confirm"],
    "verify_account_deletion_user_password"
  ),
  "sessions/sign-out": {
    title: "Sign out",
    paths: {
      "This device": ["sign_out"],
      "And forget it": ["sign_out"],
      "All devices": ["sign_out_all_devices"]
    },
    identifiers: { "And forget it": "forgetDevice" },
    files: ["account"]
  },
  "sessions/account-switching": {
    title: "Account switching",
    paths: {
      Switch: ["switch_account"],
      "Sign out one account": ["sign_out"],
      "Sign out all accounts": ["sign_out_all_accounts"]
    },
    identifiers: { "Sign out one account": "authSessionId" },
    files: ["__root", "sign-in/index"]
  },
  "sessions/sign-out-device": signOutDevices("Sign out another device", "authSessionId"),
  "sessions/sign-out-others": signOutDevices("Sign out all other devices", "allOtherDevices")
} satisfies Record<string, Flow>

export type FlowKey = keyof typeof flows
