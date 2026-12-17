/**
 * A time span: a number, an optional space and a unit, like `"10m"`,
 * `"30 days"` or `"60s"`.
 *
 * Units are seconds, minutes, hours, days, weeks and years, singular, plural
 * or abbreviated. Months are not supported. A year is 365.25 days.
 */
export type Duration = string

const MILLISECONDS_PER_UNIT: Record<string, number> = {
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  s: 1000,
  minute: 60 * 1000,
  minutes: 60 * 1000,
  min: 60 * 1000,
  mins: 60 * 1000,
  m: 60 * 1000,
  hour: 60 * 60 * 1000,
  hours: 60 * 60 * 1000,
  hr: 60 * 60 * 1000,
  hrs: 60 * 60 * 1000,
  h: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  weeks: 7 * 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  year: 365.25 * 24 * 60 * 60 * 1000,
  years: 365.25 * 24 * 60 * 60 * 1000,
  yr: 365.25 * 24 * 60 * 60 * 1000,
  yrs: 365.25 * 24 * 60 * 60 * 1000,
  y: 365.25 * 24 * 60 * 60 * 1000
}

const DURATION_PATTERN = /^(\+|-)?\s*(\d+(?:\.\d+)?)\s*([a-z]+)$/i

// Past this, a `Date` is invalid.
const MAX_DURATION_MS = 8.64e15

/** Parses a {@link Duration} into milliseconds. */
export function parseDuration(duration: Duration) {
  const matched = DURATION_PATTERN.exec(duration.trim())
  if (!matched) {
    throw new TypeError(
      `Invalid duration: ${JSON.stringify(duration)}. Expected a value like "10m" or "30 days".`
    )
  }

  const [, sign = "", amount = "0", unit = ""] = matched
  const normalized = unit.toLowerCase()
  const millisecondsPerUnit = Object.hasOwn(MILLISECONDS_PER_UNIT, normalized)
    ? MILLISECONDS_PER_UNIT[normalized]
    : undefined
  if (typeof millisecondsPerUnit !== "number") {
    throw new TypeError(
      `Unknown duration unit: ${JSON.stringify(unit)}. Months are not supported.`
    )
  }

  const milliseconds = Number(amount) * millisecondsPerUnit
  const signedMilliseconds = sign === "-" ? -milliseconds : milliseconds
  if (!(Math.abs(Date.now() + signedMilliseconds) <= MAX_DURATION_MS)) {
    throw new TypeError(
      `Duration out of range: ${JSON.stringify(duration)}. The largest supported span is about 273,000 years.`
    )
  }
  return signedMilliseconds
}

/** A {@link Duration} in whole seconds. */
export function parseDurationSeconds(duration: Duration) {
  return Math.floor(parseDuration(duration) / 1000)
}
