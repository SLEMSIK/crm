CREATE INDEX `payments_created_idx` ON `payment_requests` (`created_at`);--> statement-breakpoint
CREATE INDEX `payments_moved_idx` ON `payment_requests` (`status`,`last_moved_at`);--> statement-breakpoint
CREATE INDEX `tasks_completed_idx` ON `tasks` (`completed_at`);