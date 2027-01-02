CREATE TABLE `rate_limit` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`reset_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`secret_hash` blob NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	CONSTRAINT `fk_session_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`email_address` text,
	`name` text,
	`picture` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`target_id` text,
	`user_id` text,
	`session_id` text,
	`secret_hash` blob,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`identity_verified` integer DEFAULT false NOT NULL,
	`identifier` text,
	`code_hash` blob,
	`code_salt` blob,
	CONSTRAINT `fk_verification_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_verification_session_id_session_id_fk` FOREIGN KEY (`session_id`) REFERENCES `session`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `session_user_id_index` ON `session` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_address_index` ON `user` (`email_address`);--> statement-breakpoint
CREATE INDEX `verification_target_id_index` ON `verification` (`target_id`) WHERE ("verification"."target_id" is not null);--> statement-breakpoint
CREATE INDEX `verification_user_id_index` ON `verification` (`user_id`) WHERE ("verification"."user_id" is not null);--> statement-breakpoint
CREATE INDEX `verification_session_id_index` ON `verification` (`session_id`) WHERE ("verification"."session_id" is not null);