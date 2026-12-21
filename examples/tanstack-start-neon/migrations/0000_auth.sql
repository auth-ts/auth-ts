CREATE TABLE "account_deletion_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_address_update_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"new_email_address" text,
	"new_email_address_verification_code" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_code_signin_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"email_code_hash" "bytea" NOT NULL,
	"email_code_salt" "bytea" NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_verification_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"verifying_action" text NOT NULL,
	"verifying_action_id" text NOT NULL,
	"passkey_verification_challenge" "bytea" NOT NULL,
	"email_code_hash" "bytea",
	"email_code_salt" "bytea",
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"webauthn_credential_id" "bytea" NOT NULL,
	"webauthn_authenticator_id" "bytea" NOT NULL,
	"cose_public_key" "bytea" NOT NULL,
	"name" text NOT NULL,
	"created_at" bigint NOT NULL,
	CONSTRAINT "passkey_webauthn_credential_id_unique" UNIQUE("webauthn_credential_id")
);
--> statement-breakpoint
CREATE TABLE "passkey_deletion_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"passkey_id" text NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passkey_registration_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"passkey_webauthn_credential_id" "bytea",
	"passkey_cose_public_key" "bytea",
	"passkey_webauthn_authenticator_id" "bytea",
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "passkey_signin_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"challenge" "bytea" NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_reset_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"email_code_hash" "bytea" NOT NULL,
	"email_code_salt" "bytea" NOT NULL,
	"user_identity_verified" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_update_session" (
	"id" text PRIMARY KEY NOT NULL,
	"auth_session_id" text NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"user_identity_verified" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "signup_session" (
	"id" text PRIMARY KEY NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"target_user_id" text NOT NULL,
	"email_address" text NOT NULL,
	"email_address_verification_code" text NOT NULL,
	"email_address_verified" integer DEFAULT 0 NOT NULL,
	"passkey_webauthn_credential_id" "bytea",
	"passkey_cose_public_key" "bytea",
	"passkey_webauthn_authenticator_id" "bytea",
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"email_address" text NOT NULL,
	"password_hash" "bytea",
	"password_salt" "bytea",
	"created_at" bigint NOT NULL,
	CONSTRAINT "user_email_address_unique" UNIQUE("email_address")
);
--> statement-breakpoint
ALTER TABLE "account_deletion_session" ADD CONSTRAINT "account_deletion_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_address_update_session" ADD CONSTRAINT "email_address_update_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_code_signin_session" ADD CONSTRAINT "email_code_signin_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_verification_session" ADD CONSTRAINT "identity_verification_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey_deletion_session" ADD CONSTRAINT "passkey_deletion_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey_deletion_session" ADD CONSTRAINT "passkey_deletion_session_passkey_id_passkey_id_fk" FOREIGN KEY ("passkey_id") REFERENCES "public"."passkey"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey_registration_session" ADD CONSTRAINT "passkey_registration_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_session" ADD CONSTRAINT "password_reset_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_update_session" ADD CONSTRAINT "password_update_session_auth_session_id_auth_session_id_fk" FOREIGN KEY ("auth_session_id") REFERENCES "public"."auth_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_deletion_session_auth_session_id_index" ON "account_deletion_session" USING btree ("auth_session_id");--> statement-breakpoint
CREATE INDEX "auth_session_user_id_index" ON "auth_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_session_expires_at_index" ON "auth_session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "email_address_update_session_auth_session_id_index" ON "email_address_update_session" USING btree ("auth_session_id");--> statement-breakpoint
CREATE INDEX "email_code_signin_session_user_id_index" ON "email_code_signin_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "identity_verification_session_auth_session_id" ON "identity_verification_session" USING btree ("auth_session_id");--> statement-breakpoint
CREATE INDEX "identity_verification_session_verifying_action_id_index" ON "identity_verification_session" USING btree ("verifying_action_id");--> statement-breakpoint
CREATE INDEX "passkey_user_id_index" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "passkey_deletion_session_auth_session_id_index" ON "passkey_deletion_session" USING btree ("auth_session_id");--> statement-breakpoint
CREATE INDEX "passkey_registration_session_auth_session_id_index" ON "passkey_registration_session" USING btree ("auth_session_id");--> statement-breakpoint
CREATE INDEX "password_reset_session_user_id_index" ON "password_reset_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "password_update_session_auth_session_id_index" ON "password_update_session" USING btree ("auth_session_id");