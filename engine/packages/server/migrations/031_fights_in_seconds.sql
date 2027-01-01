-- Fights in seconds (work order 055). A cold kill now takes a sixth of its old
-- time and counts as a sixth of a job, and those fractions are kept.
ALTER TABLE tinkers ALTER COLUMN jobs_done TYPE double precision;
ALTER TABLE qualities ALTER COLUMN value TYPE double precision;

-- A kill under way keeps the share of it already done. A hot one was already
-- running in a sixth of the time, which is the time it still takes.
UPDATE tinkers t SET progress_ms = t.progress_ms / 6
FROM queue q
WHERE q.tinker_id = t.id AND q.slot = 0 AND NOT t.head_hot
  AND q.action_id LIKE 'monster.%'
  AND q.action_id NOT IN ('monster.rustmoor.scrapjaw', 'monster.cinderworks.old_bellows');

-- Fights already queued keep their hours: six quick kills for each old one.
UPDATE queue SET remaining = LEAST(remaining::bigint * 6, 2147483647)::integer
WHERE action_id LIKE 'monster.%'
  AND action_id NOT IN ('monster.rustmoor.scrapjaw', 'monster.cinderworks.old_bellows');
