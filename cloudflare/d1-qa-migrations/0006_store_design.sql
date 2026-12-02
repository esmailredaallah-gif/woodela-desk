CREATE TABLE store_design (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  revision INTEGER NOT NULL DEFAULT 0,
  release INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(draft)),
  published TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(published))
);
INSERT INTO store_design(singleton) VALUES(1);
CREATE TABLE store_design_history (
  release INTEGER PRIMARY KEY,
  document TEXT NOT NULL CHECK(json_valid(document)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO store_design_history(release,document) VALUES(0,'{}');
CREATE TRIGGER store_design_save_release AFTER UPDATE OF release ON store_design
WHEN NEW.release != OLD.release
BEGIN
  INSERT INTO store_design_history(release,document) VALUES(NEW.release,NEW.published);
END;
