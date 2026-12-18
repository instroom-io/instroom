ALTER TABLE `Influencer`
  ADD COLUMN `last_post_at` DATETIME(3) NULL,
  ADD COLUMN `last_post_url` TEXT NULL,
  ADD COLUMN `posts_checked_at` DATETIME(3) NULL,
  ADD INDEX `Influencer_last_post_at_idx` (`last_post_at`);
