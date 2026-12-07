CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`author_id` text NOT NULL,
	`parent_id` text,
	`body_json` text,
	`body_html` text DEFAULT '' NOT NULL,
	`body_text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`edited_at` integer,
	`deleted_at` integer,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `comments_entity_idx` ON `comments` (`entity_type`,`entity_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `comments_author_idx` ON `comments` (`author_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `entity_reads` (
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`user_id` text NOT NULL,
	`last_read_at` integer NOT NULL,
	PRIMARY KEY(`entity_type`, `entity_id`, `user_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recurring_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`template` text NOT NULL,
	`frequency` text NOT NULL,
	`week_days` text NOT NULL,
	`month_day` integer DEFAULT 1 NOT NULL,
	`year_month` integer DEFAULT 1 NOT NULL,
	`year_day` integer DEFAULT 1 NOT NULL,
	`time` text NOT NULL,
	`deadline_offset_days` integer,
	`deadline_time` text DEFAULT '18:00' NOT NULL,
	`end_type` text DEFAULT 'never' NOT NULL,
	`end_date` integer,
	`end_count` integer,
	`created_count` integer DEFAULT 0 NOT NULL,
	`next_run_at` integer,
	`paused` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recurring_next_idx` ON `recurring_rules` (`next_run_at`);--> statement-breakpoint
CREATE TABLE `task_checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`text` text NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`done_by_id` text,
	`done_at` integer,
	`position` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`done_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `checklist_task_idx` ON `task_checklist_items` (`task_id`,`position`);--> statement-breakpoint
CREATE TABLE `task_members` (
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	PRIMARY KEY(`task_id`, `user_id`, `role`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_members_user_idx` ON `task_members` (`user_id`,`role`,`task_id`);--> statement-breakpoint
CREATE TABLE `task_presets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`filters` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_presets_user_idx` ON `task_presets` (`user_id`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description_json` text,
	`description_html` text DEFAULT '' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`creator_id` text NOT NULL,
	`start_date` integer,
	`deadline` integer,
	`priority` text DEFAULT 'normal' NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`department_id` text,
	`parent_id` text,
	`estimate_minutes` integer,
	`recurring_rule_id` text,
	`occurrence_at` integer,
	`deadline_soon_notified_at` integer,
	`overdue_notified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer,
	`deleted_at` integer,
	FOREIGN KEY (`creator_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`parent_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recurring_rule_id`) REFERENCES `recurring_rules`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tasks_status_deadline_idx` ON `tasks` (`deleted_at`,`status`,`deadline`);--> statement-breakpoint
CREATE INDEX `tasks_creator_idx` ON `tasks` (`creator_id`,`status`,`deadline`);--> statement-breakpoint
CREATE INDEX `tasks_department_idx` ON `tasks` (`department_id`,`status`,`deadline`);--> statement-breakpoint
CREATE INDEX `tasks_parent_idx` ON `tasks` (`parent_id`);--> statement-breakpoint
CREATE INDEX `tasks_deadline_idx` ON `tasks` (`deadline`);--> statement-breakpoint
CREATE INDEX `tasks_created_idx` ON `tasks` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_occurrence_idx` ON `tasks` (`recurring_rule_id`,`occurrence_at`);--> statement-breakpoint
CREATE TABLE `time_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`user_id` text NOT NULL,
	`start` integer NOT NULL,
	`end` integer,
	`minutes` integer DEFAULT 0 NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`manual` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `time_task_idx` ON `time_entries` (`task_id`,`start`);--> statement-breakpoint
CREATE INDEX `time_user_idx` ON `time_entries` (`user_id`,`end`);--> statement-breakpoint
CREATE INDEX `time_user_start_idx` ON `time_entries` (`user_id`,`start`);--> statement-breakpoint
ALTER TABLE `files` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `users` ADD `tasks_view` text DEFAULT 'deadlines' NOT NULL;