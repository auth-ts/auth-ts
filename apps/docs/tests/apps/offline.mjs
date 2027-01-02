// Loaded before the development server. It answers for the services that the apps call, so that no
// test needs a secret or the internet.
const realFetch = globalThis.fetch

const json = (value) => Response.json(value)

const answers = {
  "api.pwnedpasswords.com": () => new Response(""),
  "oauth2.googleapis.com": () =>
    json({ access_token: "google-token", token_type: "Bearer", expires_in: 3600 }),
  "openidconnect.googleapis.com": () =>
    json({ sub: "1", email: "ada@gmail.com", email_verified: true, name: "Ada" }),
  "github.com": () => json({ access_token: "github-token", token_type: "bearer", scope: "" }),
  // This account shows nobody an email address.
  "api.github.com": ({ pathname }) =>
    json(
      pathname === "/user/emails"
        ? []
        : { id: 2, login: "octo", name: "Octo", avatar_url: "https://github.com/octo.png" }
    )
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input)
  if (["localhost", "127.0.0.1"].includes(url.hostname)) return await realFetch(input, init)
  const answer = answers[url.hostname]
  if (!answer) throw new Error("The tests have no answer for " + url.hostname)
  return answer(url)
}
