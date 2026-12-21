import { bigEndian, bigIntFromBytes } from "@oslojs/binary";
import {
  decodePKIXECDSASignature,
  ECDSAPublicKey,
  p256,
  verifyECDSASignature,
} from "@oslojs/crypto/ecdsa";
import {
  RSAPublicKey,
  sha256ObjectIdentifier,
  verifyRSASSAPKCS1v15Signature,
} from "@oslojs/crypto/rsa";
import { sha256 } from "@oslojs/crypto/sha2";
import { decodeBase64urlIgnorePadding } from "@oslojs/encoding";
import { constantTimeCompare } from "./crypto";
import type { Server } from "./server";

export const credentialProtectionPolicyUndefined = 0;
export const credentialProtectionPolicyUserVerificationOptional = 1;
export const credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList = 2;
export const credentialProtectionPolicyUserVerificationRequired = 3;

export interface AttestedCredential {
  aaguid: Uint8Array;
  credentialId: Uint8Array;
  cosePublicKey: Uint8Array;
}

export interface Authenticator {
  relyingPartyIdHash: Uint8Array;
  userPresent: boolean;
  userVerified: boolean;
  backupEligible: boolean;
  backedUp: boolean;
  signCount: number;
  attestedCredentialDefined: boolean;
  attestedCredential: AttestedCredential | null;
  credentialProtectionPolicy: number;
}

export class InvalidOrUnknownCOSEPublicKeyError extends Error {
  constructor(coseParsingError: Error) {
    super(`invalid or unknown cose public key: ${coseParsingError.message}`);
  }
}

function verifyCOSEPublicKey(cosePublicKey: Uint8Array): number {
  if (cosePublicKey.length < 1) {
    throw new Error("invalid major type");
  }
  if (cosePublicKey[0]! >> 5 !== 5) {
    throw new Error("expected map major type");
  }
  if ((cosePublicKey[0]! & 0x1f) >= 24) {
    throw new Error("cbor map too large");
  }
  const mapSize = cosePublicKey[0]! & 0x1f;
  if (mapSize < 1) {
    throw new Error("invalid map size");
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x01) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x27
    ) {
      throw new Error("expected algorithm of eddsa");
    }
    if (cosePublicKey.length < 42) {
      throw new Error("invalid eddsa public key size");
    }
    if (mapSize !== 4) {
      throw new Error("invalid eddsa public key cbor map size");
    }
    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x06) {
      throw new Error("expected curve of ed25519");
    }
    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string");
    }
    return 42;
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x02) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x26
    ) {
      throw new Error("expected algorithm of es256");
    }
    if (mapSize !== 5) {
      throw new Error("invalid es256 public key cbor map size");
    }
    if (cosePublicKey.length < 77) {
      throw new Error("invalid es256 public key size");
    }
    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x01) {
      throw new Error("expected curve of p-256");
    }
    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string");
    }
    const x = bigIntFromBytes(cosePublicKey.slice(10, 42));
    if (cosePublicKey[42] !== 0x22 || cosePublicKey[43] !== 0x58 || cosePublicKey[44] !== 32) {
      throw new Error("expected y to be a 32-byte binary string");
    }
    const y = bigIntFromBytes(cosePublicKey.slice(45, 77));
    if (!p256.isOnCurve({ x, y })) {
      throw new Error("invalid public key");
    }
    return 77;
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x03) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 7 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x39 ||
      cosePublicKey[5] !== 0x01 ||
      cosePublicKey[6] !== 0x00
    ) {
      throw new Error("expected algorithm of rs256");
    }
    if (mapSize !== 4) {
      throw new Error("invalid rs256 public key cbor map size");
    }
    if (cosePublicKey.length < 272) {
      throw new Error("invalid rs256 public key size");
    }
    if (
      cosePublicKey[7] !== 0x20 ||
      cosePublicKey[8] !== 0x59 ||
      cosePublicKey[9] !== 0x01 ||
      cosePublicKey[10] !== 0x00
    ) {
      throw new Error("expected n to be a 256-byte binary string");
    }
    if (cosePublicKey[11]! >> 7 !== 1) {
      throw new Error("expected n to be 2048 bit");
    }
    if (
      cosePublicKey[267] !== 0x21 ||
      cosePublicKey[268] !== 0x43 ||
      cosePublicKey[269] !== 0x01 ||
      cosePublicKey[270] !== 0x00 ||
      cosePublicKey[271] !== 0x01
    ) {
      throw new Error("expected e of 65537");
    }
    return 272;
  }
  throw new Error("unknown key type");
}

export async function verifyAssertionSignatureWithCOSEPublicKey(
  cosePublicKey: Uint8Array,
  signature: Uint8Array,
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array,
): Promise<boolean> {
  const message = createAssertionSignatureMessage(authenticatorData, clientDataJSON);
  if (cosePublicKey.length < 1) {
    throw new Error("invalid major type");
  }
  if (cosePublicKey[0]! >> 5 !== 5) {
    throw new Error("expected map major type");
  }
  if ((cosePublicKey[0]! & 0x1f) >= 24) {
    throw new Error("cbor map too large");
  }
  const mapSize = cosePublicKey[0]! & 0x1f;
  if (mapSize < 1) {
    throw new Error("invalid map size");
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x01) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x27
    ) {
      throw new Error("expected algorithm of eddsa");
    }
    if (cosePublicKey.length !== 42) {
      throw new Error("invalid eddsa public key size");
    }
    if (mapSize !== 4) {
      throw new Error("invalid eddsa public key cbor map size");
    }
    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x06) {
      throw new Error("expected curve of ed25519");
    }
    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string");
    }
    const x = cosePublicKey.slice(10, 42);
    const publicKey = await crypto.subtle.importKey("raw", x, { name: "Ed25519" }, false, [
      "verify",
    ]);
    return await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signature.slice(), message);
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x02) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x26
    ) {
      throw new Error("expected algorithm of es256");
    }
    if (mapSize !== 5) {
      throw new Error("invalid es256 public key cbor map size");
    }
    if (cosePublicKey.length !== 77) {
      throw new Error("invalid es256 public key size");
    }
    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x01) {
      throw new Error("expected curve of p-256");
    }
    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string");
    }
    const x = bigIntFromBytes(cosePublicKey.slice(10, 42));
    if (cosePublicKey[42] !== 0x22 || cosePublicKey[43] !== 0x58 || cosePublicKey[44] !== 32) {
      throw new Error("expected y to be a 32-byte binary string");
    }
    const y = bigIntFromBytes(cosePublicKey.slice(45, 77));
    const publicKey = new ECDSAPublicKey(p256, x, y);
    let decodedSignature;
    try {
      decodedSignature = decodePKIXECDSASignature(signature);
    } catch {
      return false;
    }
    return verifyECDSASignature(publicKey, sha256(message), decodedSignature);
  }
  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x03) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 7 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x39 ||
      cosePublicKey[5] !== 0x01 ||
      cosePublicKey[6] !== 0x00
    ) {
      throw new Error("expected algorithm of rs256");
    }
    if (mapSize !== 4) {
      throw new Error("invalid rs256 public key cbor map size");
    }
    if (cosePublicKey.length !== 272) {
      throw new Error("invalid rs256 public key size");
    }
    if (
      cosePublicKey[7] !== 0x20 ||
      cosePublicKey[8] !== 0x59 ||
      cosePublicKey[9] !== 0x01 ||
      cosePublicKey[10] !== 0x00
    ) {
      throw new Error("expected n to be a 256-byte binary string");
    }
    const n = bigIntFromBytes(cosePublicKey.slice(11, 267));
    if (n.toString(2).length !== 2048) {
      throw new Error("expected n to be 2048 bits");
    }
    if (
      cosePublicKey[267] !== 0x21 ||
      cosePublicKey[268] !== 0x43 ||
      cosePublicKey[269] !== 0x01 ||
      cosePublicKey[270] !== 0x00 ||
      cosePublicKey[271] !== 0x01
    ) {
      throw new Error("expected e of 65537");
    }
    const publicKey = new RSAPublicKey(n, 65537n);
    try {
      return verifyRSASSAPKCS1v15Signature(
        publicKey,
        sha256ObjectIdentifier,
        sha256(message),
        signature,
      );
    } catch {
      return false;
    }
  }
  throw new Error("unknown key type");
}

export function parseAuthenticatorData(authenticatorDataBytes: Uint8Array): Authenticator {
  if (authenticatorDataBytes.length < 32) {
    throw new Error("invalid relying party id");
  }
  const relyingPartyId = authenticatorDataBytes.slice(0, 32);

  if (authenticatorDataBytes.length < 33) {
    throw new Error("invalid flags");
  }
  const flags = authenticatorDataBytes[32]!;
  const userPresent = (flags & 0x01) === 1;
  const userVerified = ((flags >> 2) & 0x1) === 1;
  const backupEligible = ((flags >> 3) & 0x1) === 1;
  const backedUp = ((flags >> 4) & 0x1) === 1;
  const attestedCredentialDataIncluded = ((flags >> 6) & 0x1) === 1;
  const extensionDataIncluded = ((flags >> 7) & 0x1) === 1;

  if (authenticatorDataBytes.length < 37) {
    throw new Error("invalid sign count");
  }
  const signCount = bigEndian.uint32(authenticatorDataBytes, 33);

  let attestedCredentialData: AttestedCredential | null = null;
  let attestedCredentialDataSize = 0;
  if (attestedCredentialDataIncluded) {
    if (authenticatorDataBytes.length < 53) {
      throw new Error("invalid aaguid");
    }
    const aaguid = authenticatorDataBytes.slice(37, 53);
    if (authenticatorDataBytes.length < 55) {
      throw new Error("invalid credential id length");
    }
    const credentialIdLength = bigEndian.uint16(authenticatorDataBytes, 53);
    if (authenticatorDataBytes.length < 55 + credentialIdLength) {
      throw new Error("invalid credential id");
    }
    if (credentialIdLength > 1023) {
      throw new Error("invalid credential id size");
    }
    const credentialId = authenticatorDataBytes.slice(55, 55 + credentialIdLength);

    let publicKeySize: number;
    try {
      publicKeySize = verifyCOSEPublicKey(authenticatorDataBytes.slice(55 + credentialIdLength));
    } catch (error) {
      throw new InvalidOrUnknownCOSEPublicKeyError(error as Error);
    }

    attestedCredentialData = {
      aaguid,
      credentialId,
      cosePublicKey: authenticatorDataBytes.slice(
        55 + credentialIdLength,
        55 + credentialIdLength + publicKeySize,
      ),
    };
    attestedCredentialDataSize = 18 + credentialIdLength + publicKeySize;
  }

  let credentialProtectionPolicy = credentialProtectionPolicyUndefined;
  if (extensionDataIncluded) {
    const extensions = authenticatorDataBytes.slice(37 + attestedCredentialDataSize);
    if (extensions.length < 1) {
      throw new Error("invalid extensions cbor map");
    }
    if (extensions[0]! >> 5 !== 5) {
      throw new Error("expected map major type");
    }
    if ((extensions[0]! & 0x1f) >= 24) {
      throw new Error("cbor map too large");
    }
    const mapSize = extensions[0]! & 0x1f;
    if (mapSize !== 1) {
      throw new Error("invalid map size");
    }
    if (
      extensions.length < 13 ||
      extensions[1] !== 0x6b ||
      new TextDecoder().decode(extensions.slice(2, 13)) !== "credProtect"
    ) {
      throw new Error("unknown or invalid field");
    }
    if (extensions.length === 14 && extensions[13] === 0x01) {
      credentialProtectionPolicy = credentialProtectionPolicyUserVerificationOptional;
    } else if (extensions.length === 14 && extensions[13] === 0x02) {
      credentialProtectionPolicy =
        credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList;
    } else if (extensions.length === 14 && extensions[13] === 0x03) {
      credentialProtectionPolicy = credentialProtectionPolicyUserVerificationRequired;
    } else {
      throw new Error("invalid or unknown credProtect value");
    }
  } else if (authenticatorDataBytes.length !== 37 + attestedCredentialDataSize) {
    throw new Error("left over bytes");
  }

  return {
    relyingPartyIdHash: relyingPartyId,
    userPresent,
    userVerified,
    backupEligible,
    backedUp,
    signCount,
    attestedCredentialDefined: attestedCredentialDataIncluded,
    attestedCredential: attestedCredentialData,
    credentialProtectionPolicy,
  };
}

export function compareRelyingPartyIdAgainstHash(
  authenticator: Authenticator,
  relyingPartyId: string,
): boolean {
  const hashed = sha256(new TextEncoder().encode(relyingPartyId));
  return constantTimeCompare(hashed, authenticator.relyingPartyIdHash);
}

export const aaguidSize = 16;

export function generateChallenge(): Uint8Array {
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  return challenge;
}

export function createAssertionSignatureMessage(
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const message = new Uint8Array(authenticatorData.length + 32);
  message.set(authenticatorData);
  message.set(sha256(clientDataJSON), authenticatorData.length);
  return message;
}

export const clientTypeWebauthnGet = "webauthn.get";
export const clientTypeWebauthnCreate = "webauthn.create";

export interface Client {
  type: string;
  challenge: Uint8Array;
  origin: string;
  crossOrigin: boolean;
}

export function parseClientDataJSON(clientDataJSON: Uint8Array): Client {
  let clientDataJSONObject: unknown;
  try {
    clientDataJSONObject = JSON.parse(new TextDecoder().decode(clientDataJSON));
  } catch (error) {
    throw new Error(`failed to parse json object: ${String(error)}`);
  }
  if (
    typeof clientDataJSONObject !== "object" ||
    clientDataJSONObject === null ||
    Array.isArray(clientDataJSONObject)
  ) {
    throw new Error("failed to parse json object: not an object");
  }
  const object = clientDataJSONObject as Record<string, unknown>;

  const clientType = object.type;
  if (typeof clientType !== "string") {
    throw new Error("failed to get 'type' string value");
  }
  if (clientType !== clientTypeWebauthnGet && clientType !== clientTypeWebauthnCreate) {
    throw new Error("invalid client type");
  }

  const encodedChallenge = object.challenge;
  if (typeof encodedChallenge !== "string") {
    throw new Error("failed to get 'challenge' string value");
  }
  let challenge: Uint8Array;
  try {
    challenge = decodeBase64urlIgnorePadding(encodedChallenge);
  } catch (error) {
    throw new Error(`failed to decode base64url challenge: ${String(error)}`);
  }

  const origin = object.origin;
  if (typeof origin !== "string") {
    throw new Error("failed to get 'origin' string value");
  }

  let crossOrigin = false;
  if ("crossOrigin" in object) {
    if (typeof object.crossOrigin !== "boolean") {
      throw new Error("failed to get 'crossOrigin' bool value");
    }
    crossOrigin = object.crossOrigin;
  }

  return { type: clientType, challenge, origin, crossOrigin };
}

export function validatePasskeyRegistrationWebauthnAuthenticator(
  server: Server,
  authenticator: Authenticator,
): void {
  if (!authenticator.attestedCredentialDefined) {
    throw new Error("attested credential not defined");
  }
  if (!authenticator.userPresent) {
    throw new Error("user not present");
  }
  if (!authenticator.userVerified) {
    throw new Error("user not verified");
  }
  if (!authenticator.backupEligible && authenticator.backedUp) {
    throw new Error("invalid backup state");
  }
  if (!compareRelyingPartyIdAgainstHash(authenticator, server.webauthnRelyingPartyId)) {
    throw new Error("invalid relying party id hash");
  }
  if (
    authenticator.credentialProtectionPolicy !== credentialProtectionPolicyUndefined &&
    authenticator.credentialProtectionPolicy !== credentialProtectionPolicyUserVerificationRequired
  ) {
    throw new Error("invalid credential protection policy");
  }
}

export function validatePasskeyVerificationWebauthnAuthenticator(
  server: Server,
  authenticator: Authenticator,
): void {
  if (authenticator.attestedCredentialDefined) {
    throw new Error("attested credential defined");
  }
  if (!authenticator.userPresent) {
    throw new Error("user not present");
  }
  if (!authenticator.userVerified) {
    throw new Error("user not verified");
  }
  if (!authenticator.backupEligible && authenticator.backedUp) {
    throw new Error("invalid backup state");
  }
  if (!compareRelyingPartyIdAgainstHash(authenticator, server.webauthnRelyingPartyId)) {
    throw new Error("invalid relying party id hash");
  }
  if (authenticator.credentialProtectionPolicy !== credentialProtectionPolicyUndefined) {
    throw new Error("invalid credential protection policy");
  }
}

export function validatePasskeyVerificationWebauthnClient(
  server: Server,
  client: Client,
  challenge: Uint8Array,
): void {
  if (client.type !== clientTypeWebauthnGet) {
    throw new Error("invalid client type");
  }
  if (client.origin !== server.origin) {
    throw new Error("invalid origin");
  }
  if (!constantTimeCompare(client.challenge, challenge)) {
    throw new Error("invalid challenge");
  }
  if (client.crossOrigin) {
    throw new Error("cross origin");
  }
}
