-- ngram drops every token that contains a stopword ("a", "i"...), which breaks words like "travel" or "canada".
SET SESSION innodb_ft_enable_stopword = OFF;

-- WITH PARSER ngram lets partial words match ("trav" finds "travel"); Prisma's schema can't declare the parser.
CREATE FULLTEXT INDEX `Influencer_handle_niche_location_idx` ON `Influencer`(`handle`, `niche`, `location`) WITH PARSER ngram;
