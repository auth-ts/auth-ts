CREATE TABLE `identities` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`userId` text NOT NULL,
	`provider` text NOT NULL,
	`providerUserId` text NOT NULL,
	`label` text,
	`scope` text,
	`accessToken` text,
	`accessTokenExpiresAt` text,
	`refreshToken` text,
	`refreshTokenExpiresAt` text,
	`passwordHash` text,
	`passwordSalt` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_identities_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`userId` text NOT NULL,
	`webauthnCredentialId` text NOT NULL UNIQUE,
	`webauthnAuthenticatorId` text NOT NULL,
	`cosePublicKey` text NOT NULL,
	`name` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_passkeys_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `rateLimits` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`key` text NOT NULL UNIQUE,
	`tokenCount` integer NOT NULL,
	`lastRefilledAt` text NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`userId` text NOT NULL,
	`secretHash` text NOT NULL,
	`userAgent` text,
	`ipAddress` text,
	`amr` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_sessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `todos` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`userId` text NOT NULL,
	`title` text NOT NULL,
	`completed` integer DEFAULT false NOT NULL,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_todos_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`email` text UNIQUE,
	`phoneNumber` text UNIQUE,
	`username` text UNIQUE,
	`displayUsername` text,
	`name` text,
	`image` text,
	`type` text DEFAULT 'user' NOT NULL,
	`primaryUserId` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_users_primaryUserId_users_id_fk` FOREIGN KEY (`primaryUserId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT "usersTypeCheck" CHECK("type" in ('guest', 'user', 'admin'))
);
--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` text PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
	`secretHash` text,
	`userId` text,
	`sessionId` text,
	`codeHash` text,
	`codeSalt` text,
	`identityVerified` integer DEFAULT false NOT NULL,
	`verifyingAction` text NOT NULL,
	`verifyingActionId` text,
	`email` text,
	`phoneNumber` text,
	`challenge` text,
	`passkeyVerificationChallenge` text,
	`passkeyWebauthnCredentialId` text,
	`passkeyCosePublicKey` text,
	`passkeyWebauthnAuthenticatorId` text,
	`passkeyId` text,
	`createdAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updatedAt` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_verifications_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_verifications_sessionId_sessions_id_fk` FOREIGN KEY (`sessionId`) REFERENCES `sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `identitiesUserIdIndex` ON `identities` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `identitiesProviderUserIndex` ON `identities` (`provider`,`providerUserId`);--> statement-breakpoint
CREATE INDEX `passkeysUserIdIndex` ON `passkeys` (`userId`);--> statement-breakpoint
CREATE INDEX `rateLimitsUpdatedAtIndex` ON `rateLimits` (`updatedAt`);--> statement-breakpoint
CREATE INDEX `sessionsUserIdIndex` ON `sessions` (`userId`);--> statement-breakpoint
CREATE INDEX `sessionsCreatedAtIndex` ON `sessions` (`createdAt`);--> statement-breakpoint
CREATE INDEX `sessionsUpdatedAtIndex` ON `sessions` (`updatedAt`);--> statement-breakpoint
CREATE INDEX `todosUserIdIndex` ON `todos` (`userId`);--> statement-breakpoint
CREATE INDEX `usersPrimaryUserIdIndex` ON `users` (`primaryUserId`);--> statement-breakpoint
CREATE INDEX `verificationsUserIdIndex` ON `verifications` (`userId`);--> statement-breakpoint
CREATE INDEX `verificationsSessionIdIndex` ON `verifications` (`sessionId`);--> statement-breakpoint
CREATE INDEX `verificationsVerifyingActionIdIndex` ON `verifications` (`verifyingActionId`);--> statement-breakpoint
CREATE INDEX `verificationsPasskeyIdIndex` ON `verifications` (`passkeyId`);--> statement-breakpoint
CREATE INDEX `verificationsCreatedAtIndex` ON `verifications` (`createdAt`);