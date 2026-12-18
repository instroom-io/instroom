-- Country filter: narrows to one country, already sorted by followers. The table is MyISAM (1000-byte keys), so a 64-character prefix.
CREATE INDEX `Influencer_location_follower_count_idx` ON `Influencer`(`location`(64), `follower_count`);
