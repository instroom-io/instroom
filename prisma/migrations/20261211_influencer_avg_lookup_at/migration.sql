-- When the missing Avg Likes/Comments/Views were last looked up, so a creator is charged one lookup at most per 30 days. Additive.

ALTER TABLE `Influencer` ADD COLUMN `avg_lookup_at` DATETIME(3) NULL;
