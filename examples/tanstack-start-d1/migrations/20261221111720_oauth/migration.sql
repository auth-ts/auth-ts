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
	`providerUserId` text,
	`label` text,
	`accessToken` text,
	`refreshToken` text,
	`accessTokenExpiresAt` integer,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `signupSessions` ADD `oauthSigninSessionId` text;--> statement-breakpoint
CREATE INDEX `oauthAccountConnectionSessionsAuthSessionIdIndex` ON `oauthAccountConnectionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `oauthAccountDisconnectionSessionsAuthSessionIdIndex` ON `oauthAccountDisconnectionSessions` (`authSessionId`);--> statement-breakpoint
CREATE INDEX `oauthAccountsUserIdIndex` ON `oauthAccounts` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `oauthAccountsProviderProviderUserIdIndex` ON `oauthAccounts` (`provider`,`providerUserId`);