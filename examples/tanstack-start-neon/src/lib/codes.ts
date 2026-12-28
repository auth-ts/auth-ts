// https://demo.authts.dev has no email or text message provider, so people sign up with GitHub there.
// In demo mode, password and sign-in code authentication are disabled server-side and code delivery
// fails closed. Production apps without email or SMS delivery should leave those methods
// and contacts out of createAuth.
export const canSendCodes: boolean = import.meta.env.MODE !== "demo"
