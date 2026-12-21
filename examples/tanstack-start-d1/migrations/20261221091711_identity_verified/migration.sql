ALTER TABLE `passwordResetSessions` RENAME COLUMN `userIdentityVerified` TO `identityVerified`;--> statement-breakpoint
ALTER TABLE `passwordUpdateSessions` RENAME COLUMN `userIdentityVerified` TO `identityVerified`;--> statement-breakpoint
DROP INDEX `identityVerificationSessionsAuthSessionId`;--> statement-breakpoint
CREATE INDEX `identityVerificationSessionsAuthSessionIdIndex` ON `identityVerificationSessions` (`authSessionId`);