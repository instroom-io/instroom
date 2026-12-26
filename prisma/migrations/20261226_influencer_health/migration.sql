-- Whether a creator's Instagram or TikTok account can still be reached, kept apart from Influencer.
-- Additive: one new table. Apply BEFORE setting DISCOVERY_HEALTH=1; without that setting nothing reads it.
--
-- NO foreign key: `Influencer` is a MyISAM table on this database and InnoDB refuses an FK onto it.
-- influencer_id must have the same collation as Influencer.id, or searches can't use the primary key. Check first:
--   SELECT TABLE_NAME, COLLATION_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'Influencer' AND COLUMN_NAME = 'id';
--
-- Undo: unset DISCOVERY_HEALTH, redeploy, then DROP TABLE `InfluencerHealth`;

CREATE TABLE `InfluencerHealth` (
  `influencer_id` VARCHAR(30) NOT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'UNKNOWN',
  `status_reason` VARCHAR(100) NULL,
  `platform_creator_id` VARCHAR(100) NULL,
  `failures` INT NOT NULL DEFAULT 0,
  `checked_at` DATETIME(3) NULL,
  `last_ok_at` DATETIME(3) NULL,
  `next_check_at` DATETIME(3) NULL,
  `unavailable_since` DATETIME(3) NULL,
  `deletion_confirmed_at` DATETIME(3) NULL,
  `posts_verified_at` DATETIME(3) NULL,

  PRIMARY KEY (`influencer_id`),
  INDEX `InfluencerHealth_status_next_check_at_idx` (`status`, `next_check_at`),
  INDEX `InfluencerHealth_platform_creator_id_idx` (`platform_creator_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
