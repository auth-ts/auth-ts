CREATE TABLE `oauthAccounts` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`provider` text NOT NULL,
	`providerUserId` text NOT NULL,
	`label` text NOT NULL,
	`accessToken` text NOT NULL,
	`refreshToken` text,
	`accessTokenExpiresAt` integer,
	`refreshLockExpiresAt` integer,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	CONSTRAINT `fk_oauthAccounts_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`webauthnCredentialId` blob NOT NULL,
	`webauthnAuthenticatorId` blob NOT NULL,
	`cosePublicKey` blob NOT NULL,
	`backupEligible` integer NOT NULL,
	`signCount` integer NOT NULL,
	`name` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passkeys_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `rateLimits` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`resetAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recoveryCodes` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`codeHash` blob NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_recoveryCodes_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`ipAddress` text,
	`ipCountry` text,
	`userAgent` text,
	CONSTRAINT `fk_sessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `twoFactors` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`method` text NOT NULL,
	`key` blob,
	`lastUsedTimeStep` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_twoFactors_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`emailAddress` text,
	`phoneNumber` text,
	`username` text,
	`displayUsername` text,
	`name` text,
	`picture` text,
	`passwordHash` blob,
	`passwordSalt` blob,
	`twoFactorEnabled` integer DEFAULT false NOT NULL,
	`passkeyOnly` integer DEFAULT false NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`action` text NOT NULL,
	`targetId` text,
	`userId` text,
	`sessionId` text,
	`secretHash` blob,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`identityVerified` integer DEFAULT false NOT NULL,
	`identifier` text,
	`codeHash` blob,
	`codeSalt` blob,
	`passkeyVerificationChallenge` blob,
	`webauthnCredentialId` blob,
	`webauthnAuthenticatorId` blob,
	`cosePublicKey` blob,
	`backupEligible` integer,
	`signCount` integer,
	`totpKey` blob,
	`state` text,
	`codeVerifier` text,
	`redirectUrl` text,
	`errorUrl` text,
	CONSTRAINT `fk_verifications_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_verifications_sessionId_sessions_id_fk` FOREIGN KEY (`sessionId`) REFERENCES `sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `oauthAccountsUserIdIndex` ON `oauthAccounts` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `oauthAccountsProviderProviderUserIdIndex` ON `oauthAccounts` (`provider`,`providerUserId`);--> statement-breakpoint
CREATE INDEX `passkeysUserIdIndex` ON `passkeys` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `passkeysWebauthnCredentialIdIndex` ON `passkeys` (`webauthnCredentialId`);--> statement-breakpoint
CREATE UNIQUE INDEX `passkeysCosePublicKeyIndex` ON `passkeys` (`cosePublicKey`);--> statement-breakpoint
CREATE INDEX `recoveryCodesUserIdIndex` ON `recoveryCodes` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `recoveryCodesCodeHashIndex` ON `recoveryCodes` (`codeHash`);--> statement-breakpoint
CREATE INDEX `sessionsUserIdIndex` ON `sessions` (`userId`);--> statement-breakpoint
CREATE INDEX `sessionsExpiresAtIndex` ON `sessions` (`expiresAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `twoFactorsUserIdMethodIndex` ON `twoFactors` (`userId`,`method`);--> statement-breakpoint
CREATE UNIQUE INDEX `usersEmailAddressIndex` ON `users` (`emailAddress`);--> statement-breakpoint
CREATE UNIQUE INDEX `usersPhoneNumberIndex` ON `users` (`phoneNumber`);--> statement-breakpoint
CREATE UNIQUE INDEX `usersUsernameIndex` ON `users` (`username`);--> statement-breakpoint
CREATE INDEX `verificationsTargetIdIndex` ON `verifications` (`targetId`) WHERE ("verifications"."targetId" is not null);--> statement-breakpoint
CREATE INDEX `verificationsUserIdIndex` ON `verifications` (`userId`) WHERE ("verifications"."userId" is not null);--> statement-breakpoint
CREATE INDEX `verificationsSessionIdIndex` ON `verifications` (`sessionId`) WHERE ("verifications"."sessionId" is not null);