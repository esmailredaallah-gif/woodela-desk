ALTER TABLE owner_push_delivery ADD COLUMN state TEXT NOT NULL DEFAULT 'legacy'
  CHECK (state IN ('legacy','sending','retry','accepted','failed','skipped'));
ALTER TABLE owner_push_delivery ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE owner_push_delivery ADD COLUMN due_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE owner_push_delivery ADD COLUMN last_http INTEGER;
