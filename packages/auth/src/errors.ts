export class ItemNotFoundError extends Error {
  constructor() {
    super("item not found")
  }
}

export class ItemConflictError extends Error {
  constructor() {
    super("item conflict")
  }
}

export class LastSigninMethodError extends Error {
  constructor() {
    super("last signin method")
  }
}

export class PasskeyRequiredError extends Error {
  constructor() {
    super("passkey required")
  }
}

export class TwoFactorRequiredError extends Error {
  constructor() {
    super("two factor required")
  }
}

export class EmailAddressNotSetError extends Error {
  constructor() {
    super("email address not set")
  }
}

export class PhoneNumberNotSetError extends Error {
  constructor() {
    super("phone number not set")
  }
}

export class UsernameAlreadySetError extends Error {
  constructor() {
    super("username already set")
  }
}

export class InvalidActionValuesError extends Error {
  /** The reason is printed during development, so it can't have anything from the request in it. */
  constructor(reason: string) {
    super(reason)
  }
}
