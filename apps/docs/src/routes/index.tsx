import { pageHead } from "~/lib/metadata"
import { docsLink } from "~/lib/links"
import count from "../generated/count.json"
import { Link, createFileRoute } from "@tanstack/react-router"
import {
  ArrowRight,
  Database,
  Lock,
  ShieldCheck,
  PersonsLock,
  PersonPencil,
  ArrowRotateLeft,
  Link as Connection,
  PersonXmark,
  Fingerprint,
  LogoGithub,
  Key,
  Envelope,
  Smartphone,
  Sliders
} from "@gravity-ui/icons"
import { HomeLayout } from "fumadocs-ui/layouts/home"
import { Brand, navigation, searchTrigger, Tools, repo } from "~/components/header"
import { Code, CopyButton } from "~/components/code"
import { Demo } from "~/components/demo"

export const Route = createFileRoute("/")({
  head: () =>
    pageHead(
      "/",
      "auth.ts — Authentication for TypeScript",
      "Build sign-up, sign-in and account management with your own database and UI. Explore passkeys, passwords, email, SMS and OAuth."
    ),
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
    icon: Envelope,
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
    icon: Key,
    path: "password"
  },
  {
    name: "OAuth",
    text: "Connect Google, GitHub or your own provider.",
    icon: LogoGithub,
    path: "oauth"
  }
]

const accountLinks = [
  { name: "Usernames", path: "username", icon: PersonPencil },
  { name: "Password reset", path: "reset", icon: ArrowRotateLeft },
  { name: "Connected accounts", path: "connect", icon: Connection },
  { name: "Account deletion", path: "delete", icon: PersonXmark }
]

const serverExample = `import { createAuth } from "@auth-ts/auth"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"
import { sendCode } from "./email"

export const auth = createAuth({
  database: drizzleAdapter(db),
  emailAddress: { sendCode },
  signinCode: true,
  setCookie
})`

const clientExample = `import { authClient } from "./auth-client"
import { getErrorMessage } from "./messages"

try {
  const result = await authClient.sendAction(
    "start_email_code_signin",
    { emailAddress: "ada@example.com" }
  )

  if (result.ok) {
    window.location.assign("/sign-in/verify-email-code")
  } else {
    alert(getErrorMessage(result.errorCode))
  }
} catch (error) {
  console.error(error)
  alert("Check your inbox before you ask for another code.")
}`

function Home() {
  return (
    <>
      <HomeLayout
        className="home"
        nav={{ title: <Brand /> }}
        links={navigation.map(({ slug, text }) => ({
          text,
          url: slug ? "/docs/" + slug : "/docs"
        }))}
        slots={{ searchTrigger, themeSwitch: Tools }}
      >
        <section className="hero">
          <div className="frame">
            <div className="intro">
              <h1>
                Authentication
                <br />
                for TypeScript.
              </h1>
              <p className="summary">
                Build sign-up, sign-in and account management with your own database and your own
                UI.
              </p>
              <p className="tagline">
                No limits <span aria-hidden="true">/</span> No service{" "}
                <span aria-hidden="true">/</span> No company
              </p>
              <div className="hero-actions">
                <Link {...docsLink("installation")} className="primary">
                  Get started <ArrowRight width={17} height={17} />
                </Link>
                <Link {...docsLink("configurator")} className="secondary">
                  <Sliders width={16} height={16} />
                  Configure auth
                </Link>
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
        <p className="support">
          <Link {...docsLink("database")}>
            Drizzle with SQLite, Postgres or Cloudflare D1, or MongoDB.
          </Link>{" "}
          <Link {...docsLink("installation")}>The guides use TanStack Start.</Link>
        </p>
        <section className="methods frame">
          <h2>Ways to sign in</h2>
          <div>
            {links.map(({ name, text, icon: Icon, path }) => (
              <Link key={path} {...docsLink("sign-in/" + path)}>
                <Icon className="method-icon" />
                <h3>
                  {name} <ArrowRight width={16} height={16} />
                </h3>
                <p>{text}</p>
              </Link>
            ))}
          </div>
        </section>
        <section className="accounts frame">
          <h2>Account management</h2>
          <div>
            {accountLinks.map(({ name, path, icon: Icon }) => (
              <Link key={path} {...docsLink("account/" + path)}>
                <Icon width={20} height={20} />
                {name}
                <ArrowRight width={16} height={16} />
              </Link>
            ))}
          </div>
        </section>
        <section className="built frame">
          <div className="built-heading">
            <h2>Email sign-in from server to browser</h2>
            <Link {...docsLink("reference/actions")}>
              Explore all {count} actions <ArrowRight width={16} height={16} />
            </Link>
          </div>
          <div className="examples-pair">
            <div>
              <p>On the server, connect your database and email callbacks.</p>
              <Code title="auth.ts" code={serverExample} />
            </div>
            <div>
              <p>In the browser, request a code for the address on the form.</p>
              <Code title="sign-in.ts" code={clientExample} />
            </div>
          </div>
        </section>
        <div className="facts">
          <ul className="frame">
            <li>
              <Database />
              Accounts and sessions stay in your database.
            </li>
            <li>
              <Lock />
              Session cookies are HttpOnly.
            </li>
            <li>
              <ShieldCheck />
              Passwords are hashed with Argon2id.
            </li>
            <li>
              <PersonsLock />
              Deleting an account requires identity verification.
            </li>
          </ul>
        </div>
      </HomeLayout>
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
