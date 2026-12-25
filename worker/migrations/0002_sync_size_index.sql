-- The capacity check sums `size` over the whole table. The column sits after
-- `blob`, so reading it from the row walks the blob's overflow pages; from this
-- index the same query never touches a blob.
CREATE INDEX IF NOT EXISTS sync_size ON sync (size);
