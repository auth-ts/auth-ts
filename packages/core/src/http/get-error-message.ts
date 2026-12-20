import { builtInErrorMessages } from "../shared/error-messages"
import type { AuthErrorCode } from "./error-response"

/** Message overrides for one locale. */
export type LocaleMessages = Partial<Record<AuthErrorCode, string>>

/** Server-side message localization. */
export interface LocalizationOptions {
  /** Falls back to this locale when the request matches none. @default "en" */
  defaultLocale?: string
  /** Keyed by locale. The keys pick the locale for emails and texts. */
  messages?: Record<string, LocaleMessages>
}

/** A code's message, with per-key fallback. */
export function getErrorMessage(
  code: AuthErrorCode,
  locale: string | undefined,
  localization: LocalizationOptions | undefined,
  values: { retryAfter?: number } = {}
) {
  const defaultLocale = localization?.defaultLocale ?? "en"
  const template =
    (locale ? localization?.messages?.[locale]?.[code] : undefined) ??
    localization?.messages?.[defaultLocale]?.[code] ??
    builtInErrorMessages[code]

  return values.retryAfter === undefined
    ? template
    : template.replaceAll("{retryAfter}", String(values.retryAfter))
}
