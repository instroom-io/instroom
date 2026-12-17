-- TikTok Display API connections: a creator's OAuth tokens (encrypted) and TikTok identity. Additive.

CREATE TABLE `TikTokConnection` (
    `id` VARCHAR(30) NOT NULL,
    `influencer_id` VARCHAR(30) NOT NULL,
    `open_id` VARCHAR(100) NOT NULL,
    `username` VARCHAR(100) NULL,
    `display_name` VARCHAR(255) NULL,
    `avatar_url` TEXT NULL,
    `scope` VARCHAR(255) NOT NULL,
    `access_token` TEXT NOT NULL,
    `refresh_token` TEXT NOT NULL,
    `access_expires_at` DATETIME(3) NOT NULL,
    `refresh_expires_at` DATETIME(3) NOT NULL,
    `connected_by_brand` VARCHAR(30) NULL,
    `last_synced_at` DATETIME(3) NULL,
    `last_error` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `TikTokConnection_influencer_id_key`(`influencer_id`),
    UNIQUE INDEX `TikTokConnection_open_id_key`(`open_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `TikTokConnection` ADD CONSTRAINT `TikTokConnection_influencer_id_fkey` FOREIGN KEY (`influencer_id`) REFERENCES `Influencer`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
