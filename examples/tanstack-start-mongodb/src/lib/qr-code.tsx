import { encode } from "uqr"

// Black on white in both themes, because some apps can't scan inverted codes.
export function QRCode({ value, label }: { value: string; label: string }) {
  const { data, size } = encode(value, { border: 4 })

  const path = data
    .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")))
    .join("")

  return (
    <svg
      id="qr-code"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  )
}
