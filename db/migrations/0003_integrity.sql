-- Stage 1.1 / 1.2: rules the database enforces itself, whoever is connected.

-- Append-only tables: rows can be added, never changed or removed (PRD BAL-2, ADM-5).
-- The app's database role also lacks UPDATE and DELETE on these tables (see
-- apps/api/src/db/migrations.ts); this trigger stops the owner role too.
CREATE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END
$$;

CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER pickup_events_append_only BEFORE UPDATE OR DELETE ON pickup_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER analytics_events_append_only BEFORE UPDATE OR DELETE ON analytics_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- At most 2 open pickups per depositor (PRD BOOK-4). An advisory lock per depositor
-- makes two bookings submitted at the same moment wait for each other.
CREATE FUNCTION enforce_open_pickup_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  open_count integer;
BEGIN
  IF NEW.status NOT IN ('requested', 'assigned', 'en_route', 'arrived', 'awaiting_confirmation') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('requested', 'assigned', 'en_route', 'arrived', 'awaiting_confirmation') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.depositor_id::text, 0));

  SELECT count(*) INTO open_count
  FROM pickups
  WHERE depositor_id = NEW.depositor_id
    AND id <> NEW.id
    AND status IN ('requested', 'assigned', 'en_route', 'arrived', 'awaiting_confirmation');

  IF open_count >= 2 THEN
    RAISE EXCEPTION 'depositor already has % open pickups', open_count
      USING ERRCODE = 'check_violation', HINT = 'BOOK-4';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER pickups_open_limit BEFORE INSERT OR UPDATE OF status ON pickups
  FOR EACH ROW EXECUTE FUNCTION enforce_open_pickup_limit();
