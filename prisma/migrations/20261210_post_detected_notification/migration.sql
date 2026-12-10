-- INS-012: "Post detected" email preference (on by default).
ALTER TABLE `NotificationPreference` ADD COLUMN `post_detected` BOOLEAN NOT NULL DEFAULT true;
