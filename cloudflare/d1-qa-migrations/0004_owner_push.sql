CREATE TABLE owner_push_devices (
  endpoint TEXT PRIMARY KEY,
  subscription TEXT NOT NULL CHECK(json_valid(subscription)),
  subscribed_after INTEGER NOT NULL,
  test_requested INTEGER NOT NULL DEFAULT 0,
  test_pending INTEGER NOT NULL DEFAULT 0 CHECK(test_pending IN (0,1))
);
CREATE TABLE owner_push_delivery (
  endpoint TEXT NOT NULL REFERENCES owner_push_devices(endpoint) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  PRIMARY KEY(endpoint,seq)
);
