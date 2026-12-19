/**
 * Thrown when the server is set up wrong, rather than a request.
 *
 * Usually at construction, naming the offending option. At runtime, `getToken`
 * throws it when it finds no cookie while `cookie.path` is scoped to the auth
 * mount.
 */
export class AuthConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AuthConfigError"
  }
}
