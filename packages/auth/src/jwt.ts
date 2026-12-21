import { encodeBase64urlNoPadding } from "@oslojs/encoding";
import { encodeJWT, parseJWT } from "@oslojs/jwt";
import type { AuthSession } from "./auth_session";
import { generateItemId } from "./random";
import type { Server } from "./server";

export const accessTokenExpiresInSeconds: number = 60 * 60;

export interface AccessTokenClaims {
  iss: string;
  sub: string;
  sid: string;
  iat: number;
  exp: number;
}

interface SigningKey {
  id: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJWK: JsonWebKey;
}

const algorithm = { name: "ECDSA", namedCurve: "P-256" } as const;
const signatureAlgorithm = { name: "ECDSA", hash: "SHA-256" } as const;

async function getSigningKeys(server: Server): Promise<SigningKey[]> {
  if (server.signingKeys.length > 0) {
    return server.signingKeys;
  }

  let { results } = await server.database
    .prepare("SELECT id, privateKey, publicKey FROM jwt_signing_key ORDER BY createdAt, id")
    .all();
  if (results.length < 1) {
    const keyPair = (await crypto.subtle.generateKey(algorithm, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const privateJWK = await crypto.subtle.exportKey("jwk", keyPair.privateKey);
    const publicJWK = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    await server.database
      .prepare(
        "INSERT INTO jwt_signing_key (id, privateKey, publicKey, createdAt) VALUES (?, ?, ?, ?)",
      )
      .bind(
        generateItemId(),
        JSON.stringify(privateJWK),
        JSON.stringify(publicJWK),
        Math.floor(Date.now() / 1000),
      )
      .run();
    ({ results } = await server.database
      .prepare("SELECT id, privateKey, publicKey FROM jwt_signing_key ORDER BY createdAt, id")
      .all());
  }

  const signingKeys: SigningKey[] = [];
  for (const row of results) {
    const privateJWK = JSON.parse(row.privateKey as string) as JsonWebKey;
    const publicJWK = JSON.parse(row.publicKey as string) as JsonWebKey;
    signingKeys.push({
      id: row.id as string,
      privateKey: await crypto.subtle.importKey("jwk", privateJWK, algorithm, false, ["sign"]),
      publicKey: await crypto.subtle.importKey("jwk", publicJWK, algorithm, false, ["verify"]),
      publicJWK,
    });
  }
  server.signingKeys.push(...signingKeys);
  return signingKeys;
}

export async function createAccessToken(server: Server, authSession: AuthSession): Promise<string> {
  const signingKey = (await getSigningKeys(server))[0]!;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", typ: "JWT", kid: signingKey.id };
  const claims: AccessTokenClaims = {
    iss: server.origin,
    sub: authSession.userId,
    sid: authSession.id,
    iat: now,
    exp: now + accessTokenExpiresInSeconds,
  };
  const headerJSON = JSON.stringify(header);
  const payloadJSON = JSON.stringify(claims);
  const signingInput = new TextEncoder().encode(
    `${encodeBase64urlNoPadding(new TextEncoder().encode(headerJSON))}.${encodeBase64urlNoPadding(new TextEncoder().encode(payloadJSON))}`,
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(signatureAlgorithm, signingKey.privateKey, signingInput),
  );
  return encodeJWT(headerJSON, payloadJSON, signature);
}

export async function verifyAccessToken(
  server: Server,
  accessToken: string,
): Promise<AccessTokenClaims | null> {
  let header: object;
  let payload: object;
  let signature: Uint8Array;
  try {
    [header, payload, signature] = parseJWT(accessToken);
  } catch {
    return null;
  }
  const { alg, kid } = header as { alg?: unknown; kid?: unknown };
  if (alg !== "ES256" || typeof kid !== "string") {
    return null;
  }
  const signingKey = (await getSigningKeys(server)).find((key) => key.id === kid);
  if (signingKey === undefined) {
    return null;
  }
  const parts = accessToken.split(".");
  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const valid = await crypto.subtle.verify(
    signatureAlgorithm,
    signingKey.publicKey,
    signature.slice(),
    signingInput,
  );
  if (!valid) {
    return null;
  }
  const claims = payload as Partial<AccessTokenClaims>;
  if (
    typeof claims.sub !== "string" ||
    typeof claims.sid !== "string" ||
    typeof claims.exp !== "number" ||
    claims.iss !== server.origin
  ) {
    return null;
  }
  if (Date.now() >= claims.exp * 1000) {
    return null;
  }
  return claims as AccessTokenClaims;
}

export async function getJSONWebKeySet(server: Server): Promise<{ keys: JsonWebKey[] }> {
  const signingKeys = await getSigningKeys(server);
  return {
    keys: signingKeys.map((key) => ({
      kty: key.publicJWK.kty,
      crv: key.publicJWK.crv,
      x: key.publicJWK.x,
      y: key.publicJWK.y,
      kid: key.id,
      alg: "ES256",
      use: "sig",
    })) as JsonWebKey[],
  };
}
