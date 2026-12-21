CREATE TABLE "rate_limit" (
	"key" text PRIMARY KEY,
	"token_count" integer NOT NULL,
	"last_refilled_at" bigint NOT NULL
);
