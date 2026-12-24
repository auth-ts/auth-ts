import type { SessionInfo } from "@auth-ts/auth"
import { ClientOnly } from "@tanstack/react-router"

// Browsers can send anything here, so this is a guess to show, never something to check.
function describeUserAgent(userAgent: string | null): { name: string; mobile: boolean } {
  if (userAgent === null) {
    return { name: "Unknown device", mobile: false }
  }

  const browsers: [RegExp, string][] = [
    [/Edg(e|A|iOS)?\//, "Edge"],
    [/OPR\//, "Opera"],
    [/SamsungBrowser\//, "Samsung Internet"],
    [/(Firefox|FxiOS)\//, "Firefox"],
    [/(Chrome|CriOS)\//, "Chrome"],
    [/Safari\//, "Safari"]
  ]

  const systems: [RegExp, string][] = [
    [/iPhone/, "iPhone"],
    [/iPad/, "iPad"],
    [/Android/, "Android"],
    [/Windows/, "Windows"],
    [/Mac OS X/, "macOS"],
    [/CrOS/, "ChromeOS"],
    [/Linux/, "Linux"]
  ]

  const browser = browsers.find(([pattern]) => pattern.test(userAgent))?.[1]
  const system = systems.find(([pattern]) => pattern.test(userAgent))?.[1]
  const mobile = /iPhone|iPad|Android/.test(userAgent)

  if (browser !== undefined && system !== undefined) {
    return { name: `${browser} on ${system}`, mobile }
  }

  return { name: browser ?? system ?? "Unknown device", mobile }
}

const countryNames = new Intl.DisplayNames("en", { type: "region" })

export interface SessionDescription {
  id: string
  name: string
  mobile: boolean
  location: string | null
  createdAt: Date
  updatedAt: Date
}

export function describeSession(session: SessionInfo): SessionDescription {
  const { id, ipAddress, ipCountry, userAgent, createdAt, updatedAt } = session
  const country = ipCountry === null ? null : countryNames.of(ipCountry)

  return {
    id,
    ...describeUserAgent(userAgent),
    location: [ipAddress, country].filter(Boolean).join(", ") || null,
    createdAt,
    updatedAt
  }
}

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" })

// The server doesn't know the visitor's time zone.
function LocalTime({ date }: { date: Date }) {
  return (
    <time dateTime={date.toISOString()}>
      <ClientOnly fallback="…">{dateFormat.format(date)}</ClientOnly>
    </time>
  )
}

export function SessionDetails({ session }: { session: SessionDescription }) {
  return (
    <>
      {session.location === null ? null : <p className="session-detail">{session.location}</p>}
      <p className="session-detail">
        Signed in: <LocalTime date={session.createdAt} />
      </p>
      <p className="session-detail">
        Last active: around <LocalTime date={session.updatedAt} />
      </p>
    </>
  )
}
