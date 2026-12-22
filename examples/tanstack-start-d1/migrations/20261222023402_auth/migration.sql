CREATE TABLE `accountDeletionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_accountDeletionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `accountRecoverySessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`passkeyVerificationChallenge` blob NOT NULL,
	`passkeyWebauthnCredentialId` blob,
	`passkeyCosePublicKey` blob,
	`passkeyWebauthnAuthenticatorId` blob,
	`passkeyVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_accountRecoverySessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `applicationActionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`action` text NOT NULL,
	`operationId` text NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_applicationActionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `authSessionDeletionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`targetAuthSessionId` text,
	`allOtherDevices` integer DEFAULT 0 NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_authSessionDeletionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_authSessionDeletionSessions_targetAuthSessionId_authSessions_id_fk` FOREIGN KEY (`targetAuthSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `authSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`expiresAt` integer NOT NULL,
	`ipAddress` text,
	`ipCountry` text,
	`userAgent` text,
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
	`userPasswordVerified` integer DEFAULT 0 NOT NULL,
	`emailCodeHash` blob,
	`emailCodeSalt` blob,
	`phoneCodeHash` blob,
	`phoneCodeSalt` blob,
	`phoneCodeCreatedAt` integer,
	`oauthProvider` text,
	`oauthState` text,
	`oauthCodeVerifier` text,
	`oauthRedirectUrl` text,
	`oauthErrorUrl` text,
	`oauthStartedAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_identityVerificationSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `oauthAccountConnectionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`provider` text NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`state` text,
	`codeVerifier` text,
	`redirectUrl` text NOT NULL,
	`errorUrl` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_oauthAccountConnectionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `oauthAccountDisconnectionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`oauthAccountId` text NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_oauthAccountDisconnectionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_oauthAccountDisconnectionSessions_oauthAccountId_oauthAccounts_id_fk` FOREIGN KEY (`oauthAccountId`) REFERENCES `oauthAccounts`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `oauthAccounts` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`provider` text NOT NULL,
	`providerUserId` text NOT NULL,
	`label` text NOT NULL,
	`accessToken` text NOT NULL,
	`refreshToken` text,
	`accessTokenExpiresAt` integer,
	`refreshLockExpiresAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_oauthAccounts_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `oauthSigninSessions` (
	`id` text PRIMARY KEY,
	`secretHash` blob NOT NULL,
	`provider` text NOT NULL,
	`state` text,
	`codeVerifier` text,
	`redirectUrl` text NOT NULL,
	`errorUrl` text NOT NULL,
	`createdAt` integer NOT NULL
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
CREATE TABLE `passkeyOnlyUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`passkeyOnly` integer NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passkeyOnlyUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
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
	`emailCodeHash` blob,
	`emailCodeSalt` blob,
	`phoneCodeHash` blob,
	`phoneCodeSalt` blob,
	`startedWithUsername` integer DEFAULT 0 NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`twoFactorVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passwordResetSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `passwordUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`initialPassword` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_passwordUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `phoneCodeSigninSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`phoneCodeHash` blob NOT NULL,
	`phoneCodeSalt` blob NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_phoneCodeSigninSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `phoneNumberUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`newPhoneNumber` text,
	`newPhoneNumberVerificationCode` text,
	`newPhoneNumberVerificationCodeCreatedAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_phoneNumberUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `rateLimits` (
	`key` text PRIMARY KEY,
	`tokenCount` integer NOT NULL,
	`lastRefilledAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `recoveryCodeGenerationSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_recoveryCodeGenerationSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `recoveryCodes` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`codeHash` blob NOT NULL UNIQUE,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_recoveryCodes_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `signupSessions` (
	`id` text PRIMARY KEY,
	`secretHash` blob NOT NULL,
	`targetUserId` text NOT NULL,
	`emailAddress` text,
	`emailAddressVerificationCode` text,
	`emailAddressVerified` integer DEFAULT 0 NOT NULL,
	`phoneNumber` text,
	`phoneNumberVerificationCode` text,
	`phoneNumberVerificationCodeCreatedAt` integer,
	`phoneNumberVerified` integer DEFAULT 0 NOT NULL,
	`passkeyWebauthnCredentialId` blob,
	`passkeyCosePublicKey` blob,
	`passkeyWebauthnAuthenticatorId` blob,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `totpCredentials` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL UNIQUE,
	`encryptedKey` blob NOT NULL,
	`lastUsedTimeStep` integer NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_totpCredentials_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `twoFactorDeletionSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_twoFactorDeletionSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `twoFactorRegistrationSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`encryptedTotpKey` blob,
	`emailCodeHash` blob,
	`emailCodeSalt` blob,
	`phoneCodeHash` blob,
	`phoneCodeSalt` blob,
	`phoneCodeCreatedAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_twoFactorRegistrationSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `twoFactorVerificationSessions` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`verifyingAction` text NOT NULL,
	`passwordResetSessionId` text,
	`emailCodeHash` blob,
	`emailCodeSalt` blob,
	`phoneCodeHash` blob,
	`phoneCodeSalt` blob,
	`phoneCodeCreatedAt` integer,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_twoFactorVerificationSessions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_twoFactorVerificationSessions_passwordResetSessionId_passwordResetSessions_id_fk` FOREIGN KEY (`passwordResetSessionId`) REFERENCES `passwordResetSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `usernameUpdateSessions` (
	`id` text PRIMARY KEY,
	`authSessionId` text NOT NULL,
	`secretHash` blob NOT NULL,
	`identityVerified` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_usernameUpdateSessions_authSessionId_authSessions_id_fk` FOREIGN KEY (`authSessionId`) REFERENCES `authSessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`emailAddress` text UNIQUE,
	`phoneNumber` text UNIQUE,
	`username` text UNIQUE,
	`displayUsername` text,
	`name` text,
	`image` text,
	`passwordHash` blob,
	`passwordSalt` blob,
	`twoFactorMethod` text,
	`passkeyOnly` integer DEFAULT 0 NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `accountDeletionSessionsAuthSessionIdIndex` ON `accountDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `accountRecoverySessionsUserIdIndex` ON `accountRecoverySessions` (`userId`);--> statement-breakpoint
CREATE INDEX `applicationActionSessionsAuthSessionIdIndex` ON `applicationActionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `authSessionDeletionSessionsAuthSessionIdIndex` ON `authSessionDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `authSessionDeletionSessionsTargetAuthSessionIdIndex` ON `authSessionDeletionSessions` (`targetAuthSessionId`);--> statement-breakpoint
CREATE INDEX `authSessionsUserIdIndex` ON `authSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `authSessionsExpiresAtIndex` ON `authSessions` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `emailAddressUpdateSessionsAuthSessionIdIndex` ON `emailAddressUpdateSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `emailCodeSigninSessionsUserIdIndex` ON `emailCodeSigninSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `identityVerificationSessionsAuthSessionIdIndex` ON `identityVerificationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `identityVerificationSessionsVerifyingActionIdIndex` ON `identityVerificationSessions` (`verifyingActionId`);--> statement-breakpoint
CREATE INDEX `oauthAccountConnectionSessionsAuthSessionIdIndex` ON `oauthAccountConnectionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `oauthAccountDisconnectionSessionsAuthSessionIdIndex` ON `oauthAccountDisconnectionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `oauthAccountsUserIdIndex` ON `oauthAccounts` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `oauthAccountsProviderProviderUserIdIndex` ON `oauthAccounts` (`provider`,`providerUserId`);--> statement-breakpoint
CREATE INDEX `passkeyDeletionSessionsAuthSessionIdIndex` ON `passkeyDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `passkeyOnlyUpdateSessionsAuthSessionIdIndex` ON `passkeyOnlyUpdateSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `passkeyRegistrationSessionsAuthSessionIdIndex` ON `passkeyRegistrationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `passkeysUserIdIndex` ON `passkeys` (`userId`);--> statement-breakpoint
CREATE INDEX `passwordResetSessionsUserIdIndex` ON `passwordResetSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `passwordUpdateSessionsAuthSessionIdIndex` ON `passwordUpdateSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `phoneCodeSigninSessionsUserIdIndex` ON `phoneCodeSigninSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `phoneNumberUpdateSessionsAuthSessionIdIndex` ON `phoneNumberUpdateSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `recoveryCodeGenerationSessionsAuthSessionIdIndex` ON `recoveryCodeGenerationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `recoveryCodesUserIdIndex` ON `recoveryCodes` (`userId`);--> statement-breakpoint
CREATE INDEX `twoFactorDeletionSessionsAuthSessionIdIndex` ON `twoFactorDeletionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `twoFactorRegistrationSessionsAuthSessionIdIndex` ON `twoFactorRegistrationSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `twoFactorVerificationSessionsUserIdIndex` ON `twoFactorVerificationSessions` (`userId`);--> statement-breakpoint
CREATE INDEX `twoFactorVerificationSessionsPasswordResetSessionIdIndex` ON `twoFactorVerificationSessions` (`passwordResetSessionId`);--> statement-breakpoint
CREATE INDEX `usernameUpdateSessionsAuthSessionIdIndex` ON `usernameUpdateSessions` (`authSessionId`);