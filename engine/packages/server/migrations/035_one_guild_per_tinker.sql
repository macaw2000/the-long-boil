-- One guild per Tinker, no longer one per account (Jeremy, 1 January 2027):
-- each of a player's Tinkers joins, works, signs up and is paid as itself.
-- Guild Tokens are bound to the Tinker who earned them, so nothing pools.
-- Membership keeps account_id, to find a leader's other Tinkers; the rest
-- now go by the Tinker alone.
ALTER TABLE guild_members DROP CONSTRAINT guild_members_account_id_key;
CREATE INDEX guild_members_account ON guild_members (account_id);

-- Whom each past row stood for: the account's member of that guild, else its
-- Tinker who worked for the guild that week, else its first Tinker.
ALTER TABLE guild_week_members ADD COLUMN tinker_id bigint;
UPDATE guild_week_members w SET tinker_id = coalesce(
  (SELECT m.tinker_id FROM guild_members m WHERE m.guild_id = w.guild_id AND m.account_id = w.account_id),
  (SELECT min(s.tinker_id) FROM guild_contract_shares s JOIN tinkers t ON t.id = s.tinker_id
    WHERE s.guild_id = w.guild_id AND s.week = w.week AND t.account_id = w.account_id),
  (SELECT min(t.id) FROM tinkers t WHERE t.account_id = w.account_id));
-- An account closed by linking left its rows behind and has no Tinker to stand for it.
DELETE FROM guild_week_members WHERE tinker_id IS NULL;
ALTER TABLE guild_week_members DROP CONSTRAINT guild_week_members_pkey;
ALTER TABLE guild_week_members ADD PRIMARY KEY (guild_id, week, tinker_id);
ALTER TABLE guild_week_members DROP COLUMN account_id;

-- Linking could leave a Tinker two sign-ups in a week, one of them history: the later stands.
DELETE FROM guild_trial_signups a USING guild_trial_signups b
  WHERE a.tinker_id = b.tinker_id AND a.week = b.week AND (a.at, a.account_id) < (b.at, b.account_id);
ALTER TABLE guild_trial_signups DROP CONSTRAINT guild_trial_signups_pkey;
ALTER TABLE guild_trial_signups ADD PRIMARY KEY (tinker_id, week);
ALTER TABLE guild_trial_signups DROP COLUMN account_id;

ALTER TABLE guild_token_payments DROP CONSTRAINT guild_token_payments_pkey;
ALTER TABLE guild_token_payments ADD PRIMARY KEY (tinker_id, week, source);
ALTER TABLE guild_token_payments DROP COLUMN account_id;
