-- GoHighLevel sync jobs (INS-131): one row per account and kind, retried until
-- GHL accepts it.
--
-- NO foreign key on user_id: `User` is a MyISAM table on this database.
-- InnoDB is required: a job is claimed with a conditional update.
--
-- Additive: new table only. Apply BEFORE deploying the code that uses it.

CREATE TABLE `GhlSyncJob` (
  `id` VARCHAR(30) NOT NULL,
  `user_id` VARCHAR(30) NOT NULL,
  `kind` VARCHAR(20) NOT NULL,
  `ref` VARCHAR(100) NOT NULL,
  `plan` VARCHAR(20) NOT NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
  `attempts` INT NOT NULL DEFAULT 0,
  `next_attempt_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `last_error` TEXT NULL,
  `ghl_contact_id` VARCHAR(60) NULL,
  `ghl_card_id` VARCHAR(60) NULL,
  `synced_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  PRIMARY KEY (`id`),
  UNIQUE KEY `GhlSyncJob_user_id_kind_key` (`user_id`, `kind`),
  KEY `GhlSyncJob_status_next_attempt_at_idx` (`status`, `next_attempt_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
