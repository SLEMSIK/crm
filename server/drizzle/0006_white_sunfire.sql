CREATE TABLE `chat_drafts` (
	`user_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`content_json` text,
	`content_html` text DEFAULT '' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `chat_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `chat_folder_items` (
	`folder_id` text NOT NULL,
	`chat_id` text NOT NULL,
	PRIMARY KEY(`folder_id`, `chat_id`),
	FOREIGN KEY (`folder_id`) REFERENCES `chat_folders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_folder_items_chat_idx` ON `chat_folder_items` (`chat_id`);--> statement-breakpoint
CREATE TABLE `chat_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`emoji` text DEFAULT '📁' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_folders_owner_idx` ON `chat_folders` (`owner_id`,`position`);--> statement-breakpoint
CREATE TABLE `chat_members` (
	`chat_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`joined_at` integer NOT NULL,
	`last_read_seq` integer DEFAULT 0 NOT NULL,
	`last_read_at` integer,
	`muted_until` integer,
	`pinned_at` integer,
	`archived` integer DEFAULT false NOT NULL,
	`marked_unread` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`chat_id`, `user_id`),
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_members_user_idx` ON `chat_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `chats` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`avatar_file_id` text,
	`created_by_id` text,
	`direct_key` text,
	`who_can_post` text DEFAULT 'all' NOT NULL,
	`who_can_invite` text DEFAULT 'all' NOT NULL,
	`is_public` integer DEFAULT false NOT NULL,
	`linked_type` text,
	`linked_id` text,
	`last_message_id` text,
	`last_message_at` integer,
	`search_text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chats_direct_idx` ON `chats` (`direct_key`);--> statement-breakpoint
CREATE INDEX `chats_type_public_idx` ON `chats` (`type`,`is_public`);--> statement-breakpoint
CREATE INDEX `chats_linked_idx` ON `chats` (`linked_type`,`linked_id`);--> statement-breakpoint
CREATE TABLE `link_previews` (
	`url` text PRIMARY KEY NOT NULL,
	`data` text,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `message_files` (
	`message_id` text NOT NULL,
	`file_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`kind` text DEFAULT 'file' NOT NULL,
	`width` integer,
	`height` integer,
	`voice` text,
	PRIMARY KEY(`message_id`, `file_id`),
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `message_files_file_idx` ON `message_files` (`file_id`);--> statement-breakpoint
CREATE INDEX `message_files_chat_idx` ON `message_files` (`chat_id`,`kind`);--> statement-breakpoint
CREATE TABLE `message_marks` (
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`message_id`, `user_id`, `kind`),
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `message_mentions` (
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`message_id`, `user_id`),
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `message_mentions_user_idx` ON `message_mentions` (`user_id`,`chat_id`,`seq`);--> statement-breakpoint
CREATE TABLE `message_reactions` (
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`emoji` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`message_id`, `user_id`, `emoji`),
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`chat_id` text NOT NULL,
	`author_id` text,
	`client_id` text,
	`kind` text DEFAULT 'text' NOT NULL,
	`content_json` text,
	`content_html` text DEFAULT '' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`reply_to_id` text,
	`thread_root_id` text,
	`thread_count` integer DEFAULT 0 NOT NULL,
	`thread_last_at` integer,
	`forwarded_chat_title` text,
	`forwarded_author_name` text,
	`mention_all` integer DEFAULT false NOT NULL,
	`link_preview` text,
	`payload` text,
	`has_links` integer DEFAULT false NOT NULL,
	`pinned_at` integer,
	`pinned_by_id` text,
	`views` integer DEFAULT 0 NOT NULL,
	`edited_at` integer,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `messages_id_idx` ON `messages` (`id`);--> statement-breakpoint
CREATE INDEX `messages_chat_idx` ON `messages` (`chat_id`,`thread_root_id`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_client_idx` ON `messages` (`chat_id`,`author_id`,`client_id`);--> statement-breakpoint
CREATE INDEX `messages_thread_idx` ON `messages` (`thread_root_id`,`seq`);--> statement-breakpoint
CREATE INDEX `messages_pinned_idx` ON `messages` (`chat_id`,`pinned_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `last_seen_at` integer;--> statement-breakpoint
CREATE VIRTUAL TABLE `messages_fts` USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');
