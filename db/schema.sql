-- New MiniShare MEGA database ONLY. No old Neon/Google data is read or imported.
-- Equivalent to Db::initialize. Application does not initialize PostgreSQL unless
-- the operator explicitly passes --init-new-db.
BEGIN;
CREATE TABLE IF NOT EXISTS ms_mega_clock(id BIGINT PRIMARY KEY,revision BIGINT NOT NULL);
INSERT INTO ms_mega_clock(id,revision) VALUES(1,0) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS ms_mega_vault(id BIGINT PRIMARY KEY,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ms_mega_auth(hash TEXT PRIMARY KEY,role TEXT NOT NULL,expires BIGINT NOT NULL,label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ms_mega_files(id TEXT PRIMARY KEY,node TEXT UNIQUE NOT NULL,status TEXT NOT NULL,parent TEXT,payload TEXT NOT NULL,revision BIGINT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS ms_mega_messages(id TEXT PRIMARY KEY,file_id TEXT REFERENCES ms_mega_files(id) ON DELETE CASCADE,payload TEXT NOT NULL,revision BIGINT UNIQUE NOT NULL);
CREATE INDEX IF NOT EXISTS ms_mega_message_file ON ms_mega_messages(file_id);
CREATE TABLE IF NOT EXISTS ms_mega_changes(revision BIGINT PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ms_mega_tombstones(id TEXT PRIMARY KEY,node TEXT UNIQUE,kind TEXT NOT NULL);
COMMIT;
