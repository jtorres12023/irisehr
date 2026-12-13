-- Use explicit UTC timestamps consistently with Prisma's existing application storage.
ALTER TABLE "TimeClockSession" ALTER COLUMN "startedAt" TYPE timestamp(3) USING "startedAt" AT TIME ZONE 'UTC', ALTER COLUMN "lastPunchAt" TYPE timestamp(3) USING "lastPunchAt" AT TIME ZONE 'UTC', ALTER COLUMN "endedAt" TYPE timestamp(3) USING "endedAt" AT TIME ZONE 'UTC';
ALTER TABLE "TimeClockPunch" ALTER COLUMN "occurredAt" TYPE timestamp(3) USING "occurredAt" AT TIME ZONE 'UTC';
CREATE OR REPLACE FUNCTION time_clock_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Time records cannot be deleted';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF NEW."lastPunchAt">(clock_timestamp() AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'Future time punches are not permitted';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 OR NEW.status<>'WORKING' OR NEW."lastPunchAt"<>NEW."startedAt" OR NEW."endedAt" IS NOT NULL THEN RAISE EXCEPTION 'A shift must start working at version one';END IF;
  IF NOT EXISTS(SELECT 1 FROM "StaffProfile" s WHERE s."practiceId"=NEW."practiceId" AND s.id=NEW."staffId" AND s."userId"=NEW."userId" AND s.active AND NEW."locationId"=ANY(s."locationIds")) THEN RAISE EXCEPTION 'Clock in requires your active linked staff profile and eligible location';END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."userId"<>OLD."userId" OR NEW."staffId"<>OLD."staffId" OR NEW."staffName"<>OLD."staffName" OR NEW."locationId"<>OLD."locationId" OR NEW."locationName"<>OLD."locationName" OR NEW.timezone<>OLD.timezone OR NEW."startedAt"<>OLD."startedAt" OR OLD.status='CLOSED' OR NEW.version<>OLD.version+1 OR NEW."lastPunchAt"<OLD."lastPunchAt" OR NOT ((OLD.status='WORKING' AND NEW.status IN ('BREAK','CLOSED')) OR (OLD.status='BREAK' AND NEW.status IN ('WORKING','CLOSED'))) THEN RAISE EXCEPTION 'Time state changed; use a valid next-version clock action';END IF;
 END IF;RETURN NEW;
END $$;
