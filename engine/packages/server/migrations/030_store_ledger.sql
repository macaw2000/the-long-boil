-- A store-neutral ledger (work order 050). Crates were bought through Stripe
-- alone; Steam, the App Store and Google Play each insist on their own
-- payment system, and all four must land in one place. A bought delivery's
-- reference is now '<store>:<the store's own transaction id>', so two stores
-- can never collide and a payment still delivers once.
ALTER TABLE crate_deliveries DROP CONSTRAINT crate_deliveries_source_check;
ALTER TABLE crate_deliveries ADD CONSTRAINT crate_deliveries_source_check CHECK (source IN ('grant', 'stripe', 'steam', 'apple', 'google'));

UPDATE crate_deliveries SET reference = 'stripe:' || reference
 WHERE source = 'stripe' AND reference IS NOT NULL AND reference NOT LIKE 'stripe:%';

-- payment_intent keeps its name and its uniqueness: it is the second name a
-- store may use for a payment when it takes it back (Stripe's refund names
-- the PaymentIntent, not the Checkout Session). Other stores leave it empty.

-- A payment taken back (Jeremy, 4 December 2026). revoked_at has always
-- meant "this payment was reversed"; until now that only stopped a delivery
-- that had not happened. A reversal after delivery now takes back unopened
-- crates first, then unspent Cogs, never below zero. What was taken, and what
-- could not be, is kept here; reviewed_at is when an admin looked.
ALTER TABLE crate_deliveries
  ADD COLUMN reversed_why  text,
  ADD COLUMN took_crates   integer NOT NULL DEFAULT 0 CHECK (took_crates >= 0),
  ADD COLUMN took_cogs     integer NOT NULL DEFAULT 0 CHECK (took_cogs >= 0),
  ADD COLUMN short_cogs    integer NOT NULL DEFAULT 0 CHECK (short_cogs >= 0),
  ADD COLUMN reviewed_at   timestamptz;
-- Reversals made before this migration were all inside the lock and have been seen.
UPDATE crate_deliveries SET reversed_why = 'refunded', reviewed_at = revoked_at WHERE revoked_at IS NOT NULL;
CREATE INDEX crate_deliveries_reversed ON crate_deliveries (tinker_id) WHERE revoked_at IS NOT NULL AND reviewed_at IS NULL;
