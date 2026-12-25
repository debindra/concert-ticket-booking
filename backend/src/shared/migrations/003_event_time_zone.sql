-- The venue's IANA time zone, so a ticket can show the time on the clocks there.
ALTER TABLE events ADD COLUMN time_zone text;

-- Seeding never changes a concert that exists, so the ones already created are filled in here.
UPDATE events SET time_zone = known.time_zone
FROM (VALUES
  ('5b0c1f5e-7c1b-4d43-9a53-0d6f3f0c2a11'::uuid, 'Europe/London'),
  ('8f2a6c1e-3b7d-4e59-a1c4-2d9e7b6f0a32'::uuid, 'Australia/Sydney'),
  ('c41d9e7a-52b8-4f06-9d3e-7a1b8c2f5e64'::uuid, 'America/Chicago'),
  ('2e7b4a90-6c1f-4d38-b5a2-9f0e3d7c8b15'::uuid, 'Asia/Tokyo')
) AS known (id, time_zone)
WHERE events.id = known.id;

ALTER TABLE events ALTER COLUMN time_zone SET NOT NULL;
