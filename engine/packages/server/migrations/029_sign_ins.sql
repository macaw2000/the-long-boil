-- Many sign-ins, one account (work order 050). Until now an account was its
-- login, 'cognito:<sub>', so Google and Discord made two accounts for one
-- person and Steam, which is not a Cognito provider, could make none. A
-- sign-in is now a row here: who vouches for the player (provider) and the
-- name that provider gives them (subject). Finding the account for a token
-- goes through this table. accounts.login stays as the account's label and
-- is still unique, but a token no longer has to spell it.
--
-- provider is 'cognito' for every sign-in today, with the user pool's sub as
-- the subject; label is what the player sees ('Google', 'Discord'). Steam,
-- Apple and Google Play add their own providers in 051 to 053. A login with
-- no provider in front of it is a dev login.
CREATE TABLE sign_ins (
  provider    text NOT NULL,
  subject     text NOT NULL,
  account_id  bigint NOT NULL REFERENCES accounts (id),
  label       text,
  linked_at   timestamptz NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX sign_ins_account ON sign_ins (account_id);

INSERT INTO sign_ins (provider, subject, account_id, label, linked_at)
SELECT CASE WHEN position(':' IN login) > 1 THEN split_part(login, ':', 1) ELSE 'dev' END,
       CASE WHEN position(':' IN login) > 1 THEN substr(login, position(':' IN login) + 1) ELSE login END,
       id, provider, created_at
FROM accounts;

-- An account folded into another is closed, never deleted: its row keeps the
-- history that points at it, and says where its player went.
ALTER TABLE accounts
  ADD COLUMN closed_at   timestamptz,
  ADD COLUMN merged_into bigint REFERENCES accounts (id),
  ADD CONSTRAINT accounts_closed_whole CHECK ((closed_at IS NULL) = (merged_into IS NULL));

-- A code that joins two accounts: made by one, entered by the other, good
-- once and for ten minutes. Tries are counted per account that enters codes,
-- so a code of eight characters cannot be guessed.
CREATE TABLE link_codes (
  code        text PRIMARY KEY,
  account_id  bigint NOT NULL REFERENCES accounts (id),
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX link_codes_account ON link_codes (account_id, created_at DESC);

CREATE TABLE link_tries (
  account_id  bigint NOT NULL REFERENCES accounts (id),
  at          timestamptz NOT NULL
);
CREATE INDEX link_tries_account ON link_tries (account_id, at DESC);

-- Every link, with both account ids: the account-level log, since the event
-- log is per Tinker and a link may move none.
CREATE TABLE account_links (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at                 timestamptz NOT NULL,
  kept_account_id    bigint NOT NULL REFERENCES accounts (id),
  closed_account_id  bigint NOT NULL REFERENCES accounts (id),
  sign_ins           jsonb NOT NULL,
  tinkers            bigint[] NOT NULL,
  trading_tinker_id  bigint REFERENCES tinkers (id)
);
CREATE INDEX account_links_kept ON account_links (kept_account_id);
