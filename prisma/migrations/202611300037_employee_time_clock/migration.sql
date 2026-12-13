CREATE TABLE "TimeClockSession"(id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"userId" text NOT NULL REFERENCES "User"(id),"staffId" text NOT NULL,"staffName" text NOT NULL,"locationId" text NOT NULL,"locationName" text NOT NULL,timezone text NOT NULL,status text NOT NULL DEFAULT 'WORKING' CHECK(status IN ('WORKING','BREAK','CLOSED')),version integer NOT NULL DEFAULT 1 CHECK(version>0),"startedAt" timestamptz(3) NOT NULL,"lastPunchAt" timestamptz(3) NOT NULL,"endedAt" timestamptz(3),CHECK("lastPunchAt">="startedAt"),CHECK((status='CLOSED' AND "endedAt"="lastPunchAt") OR (status<>'CLOSED' AND "endedAt" IS NULL)),UNIQUE("practiceId",id),UNIQUE("practiceId",id,"userId"),FOREIGN KEY("practiceId","staffId") REFERENCES "StaffProfile"("practiceId",id),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId",id));
CREATE UNIQUE INDEX time_clock_one_open_user ON "TimeClockSession"("userId") WHERE "endedAt" IS NULL;
CREATE INDEX "TimeClockSession_practiceId_userId_startedAt_idx" ON "TimeClockSession"("practiceId","userId","startedAt");
CREATE TABLE "TimeClockPunch"(id text PRIMARY KEY,"practiceId" text NOT NULL,"userId" text NOT NULL,"sessionId" text NOT NULL,sequence integer NOT NULL CHECK(sequence>0),kind text NOT NULL CHECK(kind IN ('CLOCK_IN','BREAK_START','BREAK_END','CLOCK_OUT')),"occurredAt" timestamptz(3) NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,"actorName" text NOT NULL,UNIQUE("practiceId","userId","operationKey"),UNIQUE("practiceId","sessionId",sequence),FOREIGN KEY("practiceId","sessionId","userId") REFERENCES "TimeClockSession"("practiceId",id,"userId"));
CREATE INDEX "TimeClockPunch_practiceId_userId_occurredAt_idx" ON "TimeClockPunch"("practiceId","userId","occurredAt");
CREATE FUNCTION time_clock_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Time records cannot be deleted';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF NEW."lastPunchAt">clock_timestamp() THEN RAISE EXCEPTION 'Future time punches are not permitted';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 OR NEW.status<>'WORKING' OR NEW."lastPunchAt"<>NEW."startedAt" OR NEW."endedAt" IS NOT NULL THEN RAISE EXCEPTION 'A shift must start working at version one';END IF;
  IF NOT EXISTS(SELECT 1 FROM "StaffProfile" s WHERE s."practiceId"=NEW."practiceId" AND s.id=NEW."staffId" AND s."userId"=NEW."userId" AND s.active AND NEW."locationId"=ANY(s."locationIds")) THEN RAISE EXCEPTION 'Clock in requires your active linked staff profile and eligible location';END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."userId"<>OLD."userId" OR NEW."staffId"<>OLD."staffId" OR NEW."staffName"<>OLD."staffName" OR NEW."locationId"<>OLD."locationId" OR NEW."locationName"<>OLD."locationName" OR NEW.timezone<>OLD.timezone OR NEW."startedAt"<>OLD."startedAt" OR OLD.status='CLOSED' OR NEW.version<>OLD.version+1 OR NEW."lastPunchAt"<OLD."lastPunchAt" OR NOT ((OLD.status='WORKING' AND NEW.status IN ('BREAK','CLOSED')) OR (OLD.status='BREAK' AND NEW.status IN ('WORKING','CLOSED'))) THEN RAISE EXCEPTION 'Time state changed; use a valid next-version clock action';END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_clock_session_guard BEFORE INSERT OR UPDATE OR DELETE ON "TimeClockSession" FOR EACH ROW EXECUTE FUNCTION time_clock_session_guard();
CREATE FUNCTION time_clock_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE k text; BEGIN
 k:=CASE WHEN TG_OP='INSERT' THEN 'CLOCK_IN' WHEN NEW.status='CLOSED' THEN 'CLOCK_OUT' WHEN NEW.status='BREAK' THEN 'BREAK_START' ELSE 'BREAK_END' END;
 IF NOT EXISTS(SELECT 1 FROM "TimeClockPunch" p WHERE p."practiceId"=NEW."practiceId" AND p."userId"=NEW."userId" AND p."sessionId"=NEW.id AND p.sequence=NEW.version AND p.kind=k AND p."occurredAt"=NEW."lastPunchAt") THEN RAISE EXCEPTION 'Every clock change requires its original attributed punch';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER time_clock_history_guard AFTER INSERT OR UPDATE ON "TimeClockSession" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION time_clock_history_guard();
CREATE FUNCTION time_clock_punch_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "TimeClockSession";BEGIN
 SELECT * INTO s FROM "TimeClockSession" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sessionId" AND "userId"=NEW."userId";
 IF s.id IS NULL OR s.version<>NEW.sequence OR s."lastPunchAt"<>NEW."occurredAt" OR (NEW.kind='CLOCK_IN' AND (s.version<>1 OR s.status<>'WORKING')) OR (NEW.kind='BREAK_START' AND s.status<>'BREAK') OR (NEW.kind='BREAK_END' AND (s.status<>'WORKING' OR s.version=1)) OR (NEW.kind='CLOCK_OUT' AND s.status<>'CLOSED') THEN RAISE EXCEPTION 'Punch must match the current shift state and sequence';END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_clock_punch_guard BEFORE INSERT ON "TimeClockPunch" FOR EACH ROW EXECUTE FUNCTION time_clock_punch_guard();
CREATE TRIGGER immutable_time_clock_punch BEFORE UPDATE OR DELETE ON "TimeClockPunch" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['TimeClockSession','TimeClockPunch'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY personal_time_clock ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND "userId"=current_setting(''app.time_clock_user_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.time_clock_user_id'',true) AND m.active AND u.active)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND "userId"=current_setting(''app.time_clock_user_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.time_clock_user_id'',true) AND m.active AND u.active))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "TimeClockSession" TO iris_app;END IF;
END $$;
