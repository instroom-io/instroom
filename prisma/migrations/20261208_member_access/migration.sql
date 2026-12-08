-- Member access: the researcher code the owner sets (written into the brand's
-- "Sourced By" column) and the owner's per-member access changes.
-- Additive: nullable columns and one unique index (NULLs don't collide).

ALTER TABLE `BrandMember`
  ADD COLUMN `researcher_code` VARCHAR(30) NULL,
  ADD COLUMN `permissions` JSON NULL;
ALTER TABLE `BrandInvitation` ADD COLUMN `researcher_code` VARCHAR(30) NULL;

CREATE UNIQUE INDEX `BrandMember_brand_id_researcher_code_key` ON `BrandMember`(`brand_id`, `researcher_code`);
