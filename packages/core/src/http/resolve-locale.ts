import type { LocalizationOptions } from "./get-error-message"

/** Picks the locale for a request. */
export function resolveLocale(
  acceptLanguage: string | null | undefined,
  localization?: LocalizationOptions
) {
  const defaultLocale = localization?.defaultLocale ?? "en"
  const configured = Object.keys(localization?.messages ?? {})
  if (!acceptLanguage || configured.length === 0) return defaultLocale

  for (const requested of parseAcceptLanguage(acceptLanguage)) {
    const exact = configured.find(
      (locale) => locale.toLowerCase() === requested
    )
    if (exact) return exact

    const language = requested.split("-")[0]
    const byLanguage = configured.find(
      (locale) => locale.toLowerCase().split("-")[0] === language
    )
    if (byLanguage) return byLanguage
  }

  return defaultLocale
}

function parseAcceptLanguage(acceptLanguage: string) {
  return acceptLanguage
    .split(",")
    .map((entry) => {
      const [tag = "", ...parameters] = entry.trim().split(";")
      const quality = parameters
        .map((parameter) => /^\s*q=([\d.]+)\s*$/.exec(parameter))
        .find((matched) => matched !== null)
      return {
        tag: tag.trim().toLowerCase(),
        quality: quality ? Number(quality[1]) : 1
      }
    })
    .filter((entry) => entry.tag && entry.tag !== "*" && entry.quality > 0)
    .sort((left, right) => right.quality - left.quality)
    .map((entry) => entry.tag)
}
