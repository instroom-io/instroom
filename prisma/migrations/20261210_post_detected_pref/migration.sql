-- "Post detected" email toggle in Settings > Notifications. Additive, on by default.

ALTER TABLE `NotificationPreference` ADD COLUMN `post_detected` BOOLEAN NOT NULL DEFAULT true;
