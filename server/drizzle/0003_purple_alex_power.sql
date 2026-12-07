CREATE TABLE `counterparties` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`type` text DEFAULT 'legal' NOT NULL,
	`inn` text,
	`kpp` text DEFAULT '' NOT NULL,
	`ogrn` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`contact_person` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`bik` text DEFAULT '' NOT NULL,
	`bank_name` text DEFAULT '' NOT NULL,
	`account` text DEFAULT '' NOT NULL,
	`corr_account` text DEFAULT '' NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`created_by_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `counterparties_inn_idx` ON `counterparties` (`inn`);--> statement-breakpoint
CREATE INDEX `counterparties_name_idx` ON `counterparties` (`archived`,`name`);--> statement-breakpoint
CREATE TABLE `payment_files` (
	`payment_id` text NOT NULL,
	`file_id` text NOT NULL,
	`role` text NOT NULL,
	`doc_type` text,
	`added_by_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`payment_id`, `file_id`),
	FOREIGN KEY (`payment_id`) REFERENCES `payment_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `payment_files_file_idx` ON `payment_files` (`file_id`);--> statement-breakpoint
CREATE TABLE `payment_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL,
	`created_by_id` text NOT NULL,
	`counterparty_id` text,
	`counterparty_name` text DEFAULT '' NOT NULL,
	`desired_payment_date` integer,
	`pay_before` integer,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'RUB' NOT NULL,
	`vat_mode` text DEFAULT 'none' NOT NULL,
	`vat_rate` integer DEFAULT 20 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'approval' NOT NULL,
	`last_moved_by_id` text,
	`last_moved_at` integer,
	`department_id` text,
	`pay_before_soon_notified_at` integer,
	`pay_before_overdue_notified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`counterparty_id`) REFERENCES `counterparties`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`last_moved_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_seq_idx` ON `payment_requests` (`seq`);--> statement-breakpoint
CREATE INDEX `payments_status_idx` ON `payment_requests` (`deleted_at`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `payments_creator_idx` ON `payment_requests` (`created_by_id`,`status`);--> statement-breakpoint
CREATE INDEX `payments_department_idx` ON `payment_requests` (`department_id`,`status`);--> statement-breakpoint
CREATE INDEX `payments_counterparty_idx` ON `payment_requests` (`counterparty_id`);--> statement-breakpoint
CREATE INDEX `payments_pay_before_idx` ON `payment_requests` (`pay_before`);--> statement-breakpoint
CREATE TABLE `payment_status_history` (
	`id` text PRIMARY KEY NOT NULL,
	`payment_id` text NOT NULL,
	`from_status` text,
	`to_status` text NOT NULL,
	`by_id` text,
	`at` integer NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`payment_id`) REFERENCES `payment_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `payment_history_idx` ON `payment_status_history` (`payment_id`,`at`);--> statement-breakpoint
CREATE TABLE `payment_watchers` (
	`payment_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`payment_id`, `user_id`),
	FOREIGN KEY (`payment_id`) REFERENCES `payment_requests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `payment_watchers_user_idx` ON `payment_watchers` (`user_id`);