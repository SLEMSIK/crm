CREATE TABLE `event_participants` (
	`event_id` text NOT NULL,
	`user_id` text NOT NULL,
	`response` text DEFAULT 'pending' NOT NULL,
	`responded_at` integer,
	PRIMARY KEY(`event_id`, `user_id`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `event_participants_user_idx` ON `event_participants` (`user_id`,`event_id`);--> statement-breakpoint
CREATE TABLE `event_reminder_log` (
	`event_id` text NOT NULL,
	`occurrence_at` integer NOT NULL,
	`minutes` integer NOT NULL,
	`sent_at` integer NOT NULL,
	PRIMARY KEY(`event_id`, `occurrence_at`, `minutes`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description_json` text,
	`description_html` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`start` integer NOT NULL,
	`end` integer NOT NULL,
	`all_day` integer DEFAULT false NOT NULL,
	`organizer_id` text NOT NULL,
	`color` text DEFAULT 'blue' NOT NULL,
	`department_id` text,
	`reminders` text NOT NULL,
	`frequency` text,
	`week_days` text NOT NULL,
	`end_type` text DEFAULT 'never' NOT NULL,
	`end_date` integer,
	`end_count` integer,
	`ex_dates` text NOT NULL,
	`series_id` text,
	`original_start` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`organizer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`series_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_range_idx` ON `events` (`deleted_at`,`start`,`end`);--> statement-breakpoint
CREATE INDEX `events_organizer_idx` ON `events` (`organizer_id`);--> statement-breakpoint
CREATE INDEX `events_department_idx` ON `events` (`department_id`);--> statement-breakpoint
CREATE INDEX `events_series_idx` ON `events` (`series_id`);