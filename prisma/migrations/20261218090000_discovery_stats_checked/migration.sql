ALTER TABLE `Influencer` ADD COLUMN `stats_checked_at` DATETIME(3) NULL;

CREATE INDEX `Influencer_follower_count_idx` ON `Influencer`(`follower_count`);
