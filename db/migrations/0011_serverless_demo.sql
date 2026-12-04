-- Serverless hosting for the public demo (docs/VERCEL.md). With no object storage and no
-- WhatsApp or SMS accounts there, photos are kept in the database (PHOTO_STORE=db) and
-- the messages the app would send are shown on the demo's message page
-- (NOTIFY_PROVIDER=demo). Both tables stay empty in a normal deployment.

CREATE TABLE photo_objects (
  key text PRIMARY KEY,
  content_type text NOT NULL,
  body bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE demo_messages (
  id bigserial PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  recipient text NOT NULL,
  template text NOT NULL,
  body text NOT NULL,
  params jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
