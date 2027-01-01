-- Guild Trials (work order 058). As with Contracts (026), none of these
-- reference guilds or Tinkers: a sign-up is written while a Tinker's row is
-- locked and a week is settled while the guild's is, and a foreign key would
-- have each want what the other holds.
CREATE TABLE guild_trials (
  guild_id   bigint NOT NULL,
  week       timestamptz NOT NULL,
  -- Decides the fights, and is never told to a client, so no one can try a kit out first.
  seed       bigint NOT NULL,
  drawn      jsonb NOT NULL,
  -- How each trial went, in the order drawn, once the week's trials have run.
  results    jsonb,
  settled_at timestamptz,
  PRIMARY KEY (guild_id, week)
);
-- One guild a week for an account. The snapshot is all a Tinker's strength: never told to a client either.
CREATE TABLE guild_trial_signups (
  account_id bigint NOT NULL,
  week       timestamptz NOT NULL,
  guild_id   bigint NOT NULL,
  tinker_id  bigint NOT NULL,
  skilling   text,
  combat     boolean NOT NULL,
  snapshot   jsonb NOT NULL,
  at         timestamptz NOT NULL,
  PRIMARY KEY (account_id, week)
);
CREATE INDEX guild_trial_signed ON guild_trial_signups (guild_id, week);

ALTER TABLE guilds
  ADD COLUMN trial_points integer NOT NULL DEFAULT 0 CHECK (trial_points >= 0),
  ADD COLUMN trial_buildings jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN trial_bests jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tinkers ADD COLUMN keepsakes jsonb NOT NULL DEFAULT '{}';

-- A week now pays an account twice: for its Contracts and for its Trials.
ALTER TABLE guild_token_payments ADD COLUMN source text NOT NULL DEFAULT 'contracts';
ALTER TABLE guild_token_payments DROP CONSTRAINT guild_token_payments_pkey;
ALTER TABLE guild_token_payments ADD PRIMARY KEY (account_id, week, source);
