ALTER TABLE appointments
  ADD COLUMN walk_in_reason VARCHAR(255) NOT NULL DEFAULT '' AFTER is_walk_in;
