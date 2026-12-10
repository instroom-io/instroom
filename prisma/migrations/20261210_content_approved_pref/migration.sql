-- "Content approved" email toggle in Settings > Notifications. Additive, on by default.

ALTER TABLE `NotificationPreference` ADD COLUMN `content_approved` BOOLEAN NOT NULL DEFAULT true;
