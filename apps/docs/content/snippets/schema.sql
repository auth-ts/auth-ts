create table "users" (
  "id" uuid primary key default gen_random_uuid(),
  "email" text unique,
  "phoneNumber" text unique,
  "username" text unique,
  "displayUsername" text,
  "name" text,
  "image" text,
  "type" text not null default 'user' check ("type" in ('guest', 'user', 'admin')),
  "primaryUserId" uuid references "users" on delete cascade,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index on "users" ("primaryUserId");

create table "sessions" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" uuid not null references "users" on delete cascade,
  "secretHash" text not null,
  "userAgent" text,
  "ipAddress" text,
  "amr" text[],
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index on "sessions" ("userId");
create index on "sessions" ("createdAt");
create index on "sessions" ("updatedAt");

create table "verifications" (
  "id" uuid primary key default gen_random_uuid(),
  "secretHash" text,
  "userId" uuid references "users" on delete cascade,
  "sessionId" uuid references "sessions" on delete cascade,
  "codeHash" text,
  "codeSalt" text,
  "identityVerified" boolean not null default false,
  "verifyingAction" text not null,
  "verifyingActionId" uuid,
  "email" text,
  "phoneNumber" text,
  "challenge" text,
  "passkeyVerificationChallenge" text,
  "passkeyWebauthnCredentialId" text,
  "passkeyCosePublicKey" text,
  "passkeyWebauthnAuthenticatorId" text,
  "passkeyId" uuid,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index on "verifications" ("userId");
create index on "verifications" ("sessionId");
create index on "verifications" ("verifyingActionId");
create index on "verifications" ("passkeyId");
create index on "verifications" ("createdAt");

create table "passkeys" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" uuid not null references "users" on delete cascade,
  "webauthnCredentialId" text not null unique,
  "webauthnAuthenticatorId" text not null,
  "cosePublicKey" text not null,
  "name" text not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index on "passkeys" ("userId");

create table "rateLimits" (
  "id" uuid primary key default gen_random_uuid(),
  "key" text not null unique,
  "tokenCount" integer not null,
  "lastRefilledAt" timestamptz not null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index on "rateLimits" ("updatedAt");

create table "identities" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" uuid not null references "users" on delete cascade,
  "provider" text not null,
  "providerUserId" text not null,
  "label" text,
  "scope" text,
  "accessToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshToken" text,
  "refreshTokenExpiresAt" timestamptz,
  "passwordHash" text,
  "passwordSalt" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  unique ("provider", "providerUserId")
);
create index on "identities" ("userId");

alter table "users" enable row level security;
alter table "sessions" enable row level security;
alter table "verifications" enable row level security;
alter table "passkeys" enable row level security;
alter table "rateLimits" enable row level security;
alter table "identities" enable row level security;
