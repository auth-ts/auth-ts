const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function isIPv4(value: string): boolean {
  const matched = IPV4.exec(value)
  if (!matched) return false

  return matched.slice(1).every((octet) => {
    if (octet.length > 1 && octet.startsWith("0")) return false
    return Number(octet) <= 255
  })
}

const IPV6_GROUP = /^[0-9a-fA-F]{1,4}$/

function isIPv6(value: string): boolean {
  const halves = value.split("::")
  if (halves.length > 2) return false

  const left = countGroups(halves[0] ?? "", halves.length === 1)
  if (left === null) return false
  if (halves.length === 1) return left === 8

  const right = countGroups(halves[1] ?? "", true)
  return right !== null && left + right < 8
}

function countGroups(side: string, allowTail: boolean): number | null {
  if (side === "") return 0
  const groups = side.split(":")
  const tail = groups[groups.length - 1] ?? ""
  const dotted = tail.includes(".")
  if (dotted && (!allowTail || !isIPv4(tail))) return null

  const head = dotted ? groups.slice(0, -1) : groups
  if (!head.every((group) => IPV6_GROUP.test(group))) return null

  return dotted ? head.length + 2 : head.length
}

/** True for an IPv4 or IPv6 address. */
export function isIpAddress(value: string): boolean {
  return isIPv4(value) || isIPv6(value)
}

/** The client IP from one header. */
export function getIpAddress(
  headers: Headers,
  header: string
): string | undefined {
  const value = headers.get(header)

  return value && isIpAddress(value) ? value : undefined
}
