ALTER TABLE "password_reset_session" RENAME COLUMN "user_identity_verified" TO "identity_verified";--> statement-breakpoint
ALTER TABLE "password_update_session" RENAME COLUMN "user_identity_verified" TO "identity_verified";--> statement-breakpoint
ALTER INDEX "identity_verification_session_auth_session_id" RENAME TO "identity_verification_session_auth_session_id_index";