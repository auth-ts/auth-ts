-- Neon Data API grants
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, UPDATE, INSERT, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT SELECT, UPDATE, INSERT, DELETE ON TABLES TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

revoke select on "sessions" from authenticated;
grant select ("id", "userId", "userAgent", "ipAddress", "amr", "createdAt", "updatedAt") on "sessions" to authenticated;

revoke select on "identities" from authenticated;
grant select ("id", "userId", "provider", "providerUserId", "label", "scope", "createdAt", "updatedAt") on "identities" to authenticated;
revoke delete on "identities" from authenticated;

revoke select on "passkeys" from authenticated;
grant select ("id", "userId", "webauthnCredentialId", "webauthnAuthenticatorId", "name", "createdAt", "updatedAt") on "passkeys" to authenticated;

revoke update on table "users" from authenticated;
grant update ("name", "image", "updatedAt") on table "users" to authenticated;
