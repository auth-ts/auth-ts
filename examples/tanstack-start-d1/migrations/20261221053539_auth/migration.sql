CREATE TABLE `accountDeletionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_accountDeletionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `authSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`createdAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	CONSTRAINT `fk_authSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `emailAddressUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`newEmailAddress` text,
	`newEmailAddressVerificationCode` text,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_emailAddressUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `emailCodeSigninSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`emailCodeHash` blob NOT NULL,
	`emailCodeSalt` blob NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_emailCodeSigninSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `identityVerificationSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`verifyingAction` text NOT NULL,
	`verifyingActionId` text NOT NULL,
	`passkeyVerificationChallenge` blob NOT NULL,
	`emailCodeHash` blob,
	`emailCodeSalt` blob,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_identityVerificationSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passkeyDeletionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`passkeyId` text NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passkeyDeletionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_passkeyDeletionSessions_passkeyId_passkeys_id_fk` FOREIGN KEY (`passkeyId`) REFERENCES `passkeys`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passkeyRegistrationSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`passkeyWebauthnCredentialId` blob,
	`passkeyCosePublicKey` blob,
	`passkeyWebauthnAuthenticatorId` blob,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passkeyRegistrationSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passkeySigninAttempts` (
	`id` text PRIMARY KEY,
	`challenge` blob NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`webauthnCredentialId` blob NOT NULL UNIQUE,
	`webauthnAuthenticatorId` blob NOT NULL,
	`cosePublicKey` blob NOT NULL,
	`name` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passkeys_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passwordResetSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`emailCodeHash` blob NOT NULL,
	`emailCodeSalt` blob NOT NULL,
	`userIdentityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passwordResetSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passwordUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`userIdentityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passwordUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `signupSessions` (
	`id` text PRIMARY KEY,
	`secretHash` blob NOT NULL,
	`targetUserId` text NOT NULL,
	`emailAddress` text NOT NULL,
	`emailAddressVerificationCode` text NOT NULL,
	`emailAddressVerified` integer DEFAULT 0 NOT NULL,
	`passkeyWebauthnCredentialId` blob,
	`passkeyCosePublicKey` blob,
	`passkeyWebauthnAuthenticatorId` blob,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`emailAddress` text NOT NULL UNIQUE,
	`passwordHash` blob,
	`passwordSalt` blob,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `accountDeletionSessionsAuthSessionIdIndex` ON `accountDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `authSessionsUserIdIndex` ON `authSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `authSessionsExpiresAtIndex` ON `authSessions` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `emailAddressUpdateSessionsAuthSessionIdIndex` ON `emailAddressUpdateSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `emailCodeSigninSessionsUserIdIndex` ON `emailCodeSigninSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `identityVerificationSessionsAuthSessionId` ON `identityVerificationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `identityVerificationSessionsVerifyingActionIdIndex` ON `identityVerificationSessions` (`verifyingActionId`);--> statement-breakpoint
CREATE INDEX `passkeyDeletionSessionsAuthSessionIdIndex` ON `passkeyDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `passkeyRegistrationSessionsAuthSessionIdIndex` ON `passkeyRegistrationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `passkeysUserIdIndex` ON `passkeys` (`userId`);--> statement-breakpoint
CREATE INDEX `passwordResetSessionsUserIdIndex` ON `passwordResetSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `passwordUpdateSessionsAuthSessionIdIndex` ON `passwordUpdateSessions` (`authSessionId`);