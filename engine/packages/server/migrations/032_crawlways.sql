-- Work orders 056 and 057: the Crawlways. A Tinker's lamps, depth, tokens and
-- kit, as one projection beside the event log. Empty until first opened.
ALTER TABLE tinkers
  ADD COLUMN crawl jsonb NOT NULL DEFAULT '{}';
