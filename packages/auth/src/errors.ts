export class ItemNotFoundError extends Error {
  constructor() {
    super("item not found");
  }
}

export class ItemConflictError extends Error {
  constructor() {
    super("item conflict");
  }
}
