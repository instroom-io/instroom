-- Chrome extension billing: Extension Pro subscriptions, credits, and the
-- profiles each account has already paid a credit for.
--
-- NO foreign keys on user_id: `User` is a MyISAM table on this database and
-- InnoDB refuses an FK onto it (see 20261124_add_extension_tokens).
-- InnoDB is required here: credits are charged with conditional updates that
-- rely on row locks.
--
-- Additive: new tables only. Apply BEFORE deploying the code that reads them.

CREATE TABLE `ExtensionSubscription` (
  `id` VARCHAR(30) NOT NULL,
  `user_id` VARCHAR(30) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'active',
  `billing_cycle` VARCHAR(10) NOT NULL DEFAULT 'monthly',
  `payment_customer_id` VARCHAR(191) NULL,
  `payment_subscription_id` VARCHAR(191) NULL,
  `current_period_start` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `current_period_end` DATETIME(3) NULL,
  `ended_at` DATETIME(3) NULL,
  `last_webhook_event_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  PRIMARY KEY (`id`),
  UNIQUE KEY `ExtensionSubscription_user_id_key` (`user_id`),
  UNIQUE KEY `ExtensionSubscription_payment_subscription_id_key` (`payment_subscription_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ExtensionCreditAccount` (
  `id` VARCHAR(30) NOT NULL,
  `owner_key` VARCHAR(80) NOT NULL,
  `user_id` VARCHAR(30) NULL,
  `credits_used` INT NOT NULL DEFAULT 0,
  `paid_period` VARCHAR(7) NOT NULL DEFAULT '',
  `paid_used` INT NOT NULL DEFAULT 0,
  `merged_into_id` VARCHAR(30) NULL,
  `created_ip_hash` VARCHAR(64) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  PRIMARY KEY (`id`),
  UNIQUE KEY `ExtensionCreditAccount_owner_key_key` (`owner_key`),
  KEY `ExtensionCreditAccount_user_id_idx` (`user_id`),
  KEY `ExtensionCreditAccount_created_ip_hash_created_at_idx` (`created_ip_hash`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ExtensionLookup` (
  `id` VARCHAR(30) NOT NULL,
  `account_id` VARCHAR(30) NOT NULL,
  `platform` VARCHAR(20) NOT NULL,
  `handle` VARCHAR(64) NOT NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'pending',
  `charged_to` VARCHAR(10) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`id`),
  UNIQUE KEY `ExtensionLookup_account_id_platform_handle_key` (`account_id`, `platform`, `handle`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
