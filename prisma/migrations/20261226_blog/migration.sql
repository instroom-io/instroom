-- Website blog (INS-147): posts, and the old addresses of published posts.
--
-- InnoDB is required: a changed address is saved together with its redirect.
--
-- Additive: new tables only. Apply BEFORE deploying the code that uses them.

CREATE TABLE `BlogPost` (
  `id` VARCHAR(30) NOT NULL,
  `slug` VARCHAR(120) NOT NULL,
  `title` VARCHAR(1000) NOT NULL,
  `seo_title` VARCHAR(1000) NOT NULL DEFAULT '',
  `seo_description` TEXT NOT NULL,
  `author` VARCHAR(500) NOT NULL DEFAULT '',
  `cover_url` VARCHAR(500) NULL,
  `cover_alt` VARCHAR(1000) NOT NULL DEFAULT '',
  `body` LONGTEXT NOT NULL,
  `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
  `published_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,

  PRIMARY KEY (`id`),
  UNIQUE KEY `BlogPost_slug_key` (`slug`),
  KEY `BlogPost_status_published_at_idx` (`status`, `published_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `BlogSlugRedirect` (
  `slug` VARCHAR(120) NOT NULL,
  `post_id` VARCHAR(30) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (`slug`),
  KEY `BlogSlugRedirect_post_id_idx` (`post_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
