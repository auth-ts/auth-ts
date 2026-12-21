CREATE TABLE `rateLimits` (
	`key` text PRIMARY KEY,
	`tokenCount` integer NOT NULL,
	`lastRefilledAt` integer NOT NULL
);
