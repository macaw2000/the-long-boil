-- Scrapjaw's Den (work order 059). As with the trials (033), none of these
-- reference Tinkers: a seat is offered while a party's row is locked, and a
-- foreign key would have it want the Tinker's too.
CREATE TABLE den_parties (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  leader_id bigint NOT NULL,
  at        timestamptz NOT NULL
);
-- Who is in a party, asked into it, or lent to it. A seat with no row goes to a hired hand.
CREATE TABLE den_seats (
  party_id  bigint NOT NULL REFERENCES den_parties (id) ON DELETE CASCADE,
  tinker_id bigint NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('in', 'invited', 'lent')),
  at        timestamptz NOT NULL,
  PRIMARY KEY (party_id, tinker_id)
);
-- One party at a time; a Tinker may be asked into, or lent to, any number.
CREATE UNIQUE INDEX den_one_party ON den_seats (tinker_id) WHERE kind = 'in';
CREATE INDEX den_seat_tinker ON den_seats (tinker_id);

-- Every run, with what each of the three did and each player's own loot.
CREATE TABLE den_runs (
  id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at     timestamptz NOT NULL,
  seed   bigint NOT NULL,
  result jsonb NOT NULL
);
CREATE TABLE den_run_tinkers (
  tinker_id bigint NOT NULL,
  run_id    bigint NOT NULL REFERENCES den_runs (id) ON DELETE CASCADE,
  PRIMARY KEY (tinker_id, run_id)
);

ALTER TABLE tinkers
  ADD COLUMN den jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN lends boolean NOT NULL DEFAULT false;
