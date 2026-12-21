CREATE TABLE "oauth_account" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_user_id" text NOT NULL,
	"label" text NOT NULL,
	"access_token" text NOT NULL,
	"refresh_token" text,
	"access_token_expires_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_account_connection_session" (
	"id" text PRIMARY KEY,
	"auth_session_id" text NOT NULL,
	"secret_hash" bytea NOT NULL,
	"provider" text NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"state" text,
	"code_verifier" text,
	"redirect_url" text NOT NULL,
	"error_url" text NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_account_disconnection_session" (
	"id" text PRIMARY KEY,
	"auth_session_id" text NOT NULL,
	"secret_hash" bytea NOT NULL,
	"oauth_account_id" text NOT NULL,
	"identity_verified" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_signin_session" (
	"id" text PRIMARY KEY,
	"secret_hash" bytea NOT NULL,
	"provider" text NOT NULL,
	"state" text,
	"code_verifier" text,
	"redirect_url" text NOT NULL,
	"error_url" text NOT NULL,
	"provider_user_id" text,
	"label" text,
	"access_token" text,
	"refresh_token" text,
	"access_token_expires_at" bigint,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signup_session" ADD COLUMN "oauth_signin_session_id" text;--> statement-breakpoint
CREATE INDEX "oauth_account_user_id_index" ON "oauth_account" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_account_provider_provider_user_id_index" ON "oauth_account" ("provider","provider_user_id");--> statement-breakpoint
CREATE INDEX "oauth_account_connection_session_auth_session_id_index" ON "oauth_account_connection_session" ("auth_session_id");--> statement-breakpoint
CREATE INDEX "oauth_account_disconnection_session_auth_session_id_index" ON "oauth_account_disconnection_session" ("auth_session_id");--> statement-breakpoint
ALTER TABLE "oauth_account" ADD CONSTRAINT "oauth_account_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_account_connection_session" ADD CONSTRAINT "oauth_account_connection_session_NvHhnlZI06YB_fkey" FOREIGN KEY ("auth_session_id") REFERENCES "auth_session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_account_disconnection_session" ADD CONSTRAINT "oauth_account_disconnection_session_D4W2lTvRNru5_fkey" FOREIGN KEY ("auth_session_id") REFERENCES "auth_session"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "oauth_account_disconnection_session" ADD CONSTRAINT "oauth_account_disconnection_session_ljcT0GloeZGJ_fkey" FOREIGN KEY ("oauth_account_id") REFERENCES "oauth_account"("id") ON DELETE CASCADE;