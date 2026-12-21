// https://demo.authts.dev has no email or text message provider, so people sign up with GitHub there.
export const canSendCodes: boolean = import.meta.env.MODE !== "demo"
