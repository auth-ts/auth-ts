import count from "../generated/count.json"
import { createFileRoute } from "@tanstack/react-router"
import {
  ArrowRight,
  ArrowUpRight,
  Fingerprint,
  KeyRound,
  Mail,
  Smartphone,
  MessagesSquare,
  SlidersHorizontal
} from "lucide-react"
import { Brand, SiteHeader, repo } from "~/components/header"
import { CopyButton } from "~/components/code"
import { Demo } from "~/components/demo"
import { GitHubIcon } from "~/components/github-icon"

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "auth.ts — Authentication for TypeScript" },
      {
        name: "description",
        content:
          "Build sign-up, sign-in and account management with your own database and UI. Explore passkeys, passwords, email, SMS and OAuth."
      },
      { property: "og:title", content: "auth.ts — Authentication for TypeScript" },
      { property: "og:url", content: "https://authts.dev" }
    ],
    links: [{ rel: "canonical", href: "https://authts.dev/" }]
  }),
  component: Home
})

function FingerprintArt() {
  return (
    <svg className="fingerprint" viewBox="0 0 720 720" fill="none" aria-hidden="true">
      <g
        transform="rotate(28 360 360)"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      >
        {Array.from({ length: 30 }, (_, i) => {
          const rx = 23 + i * 10,
            ry = 33 + i * 10

          return (
            <path
              key={i}
              d={`M${360 - rx - 74} 690 C${360 - rx + 44} 575 ${360 - rx} 470 ${360 - rx} 323 a${rx} ${ry} 0 0 1 ${rx * 2} 0 C${360 + rx} 455 ${360 + rx + 64} 590 ${360 + rx - 84} 728`}
              strokeDasharray={`${130 + (i % 7) * 43} ${9 + (i % 5) * 3} ${260 + i * 4} ${i % 3 ? 8 : 28}`}
              strokeDashoffset={i * 29}
            />
          )
        })}
      </g>
    </svg>
  )
}

const links = [
  {
    name: "Email codes",
    text: "Send a one-time code to an inbox.",
    icon: Mail,
    path: "email"
  },
  {
    name: "Text messages",
    text: "Verify a phone number by SMS.",
    icon: Smartphone,
    path: "phone"
  },
  {
    name: "Passkeys",
    text: "Use a device, password manager or security key.",
    icon: Fingerprint,
    path: "passkey"
  },
  {
    name: "Passwords",
    text: "Set, change and reset a password.",
    icon: KeyRound,
    path: "password"
  },
  {
    name: "OAuth",
    text: "Connect Google, GitHub or your own provider.",
    icon: GitHubIcon,
    path: "oauth"
  }
]

function Home() {
  return (
    <>
      <SiteHeader />
      <main className="home">
        <section className="hero">
          <div className="frame">
            <div className="intro">
              <h1>
                Authentication
                <br />
                for TypeScript.
              </h1>
              <p>
                Build sign-up, sign-in and account management with your own database and your own
                UI.
              </p>
              <div className="hero-actions">
                <a href="/docs" className="primary">
                  Get started <ArrowRight size={17} />
                </a>
                <a href="/docs/configurator" className="secondary">
                  <SlidersHorizontal size={16} />
                  Configure auth
                </a>
              </div>
              <div className="install">
                <code>
                  <span>$</span> pnpm add @auth-ts/auth
                </code>
                <CopyButton text="pnpm add @auth-ts/auth" label="Copy install command" />
              </div>
            </div>
            <div className="art">
              <FingerprintArt />
              <Demo />
            </div>
          </div>
        </section>
        <section className="methods frame">
          <h2>Ways to sign in</h2>
          <div>
            {links.map(({ name, text, icon: Icon, path }) => (
              <a key={path} href={"/docs/sign-in/" + path}>
                <Icon className="method-icon" />
                <h3>
                  {name} <ArrowUpRight size={16} />
                </h3>
                <p>{text}</p>
              </a>
            ))}
          </div>
        </section>
        <section className="built frame">
          <MessagesSquare size={26} />
          <h2>One client for every flow</h2>
          <p>
            Follow a request from the first click to a signed-in session. See what to send, what
            comes back and how to handle errors.
          </p>
          <a href="/docs/reference/actions">
            Explore all {count} actions <ArrowRight size={16} />
          </a>
        </section>
      </main>
      <footer className="frame foot">
        <Brand />
        <span>
          Based on <a href="https://auth.pilcrowonpaper.com/">Pilcrow’s Auth Book</a> and examples.
        </span>
        <a href={repo}>GitHub</a>
      </footer>
    </>
  )
}
