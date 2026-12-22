CREATE TABLE `ReportShareLink` (
    `id` VARCHAR(30) NOT NULL,
    `token` VARCHAR(64) NOT NULL,
    `brand_id` VARCHAR(30) NOT NULL,
    `created_by` VARCHAR(30) NOT NULL,
    `filters` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `revoked_at` DATETIME(3) NULL,

    UNIQUE INDEX `ReportShareLink_token_key`(`token`),
    INDEX `ReportShareLink_brand_id_idx`(`brand_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
