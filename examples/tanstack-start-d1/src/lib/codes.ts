// https://demo.authts.dev has no email or text message provider, so people sign up with GitHub there.
// This only hides UI controls in demo mode; production apps without email or SMS delivery should
// omit those methods and callbacks from createAuth.
export const canSendCodes: boolean = import.meta.env.MODE !== "demo"
