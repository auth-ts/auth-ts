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

export class EmailAddressNotSetError extends Error {
  constructor() {
    super("email address not set")
  }
}
