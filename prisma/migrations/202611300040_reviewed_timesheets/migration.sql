ALTER TABLE "Membership" ADD COLUMN "timekeepingManager" boolean NOT NULL DEFAULT false, ADD COLUMN "timekeepingVersion" integer NOT NULL DEFAULT 1 CHECK("timekeepingVersion">0);
CREATE TABLE "TimekeepingOperation"(id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"actorId" text NOT NULL REFERENCES "User"(id),"operationKey" text NOT NULL,kind text NOT NULL,fingerprint text NOT NULL,result jsonb NOT NULL,snapshot jsonb NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId","actorId","operationKey"));
CREATE TABLE "TimeCorrection"(id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"userId" text NOT NULL REFERENCES "User"(id),"sourceKey" text NOT NULL,"sessionId" text,"supersedesId" text,"locationId" text NOT NULL,"locationName" text NOT NULL,timezone text NOT NULL,"startedAt" timestamp(3) NOT NULL,"endedAt" timestamp(3) NOT NULL CHECK("endedAt">"startedAt"),breaks jsonb NOT NULL,"basisFingerprint" text NOT NULL,original jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),FOREIGN KEY("practiceId","sessionId","userId") REFERENCES "TimeClockSession"("practiceId",id,"userId"),FOREIGN KEY("practiceId","supersedesId") REFERENCES "TimeCorrection"("practiceId",id),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId",id));
CREATE INDEX "TimeCorrection_practiceId_userId_startedAt_idx" ON "TimeCorrection"("practiceId","userId","startedAt");
CREATE TABLE "TimeCorrectionEvent"(id text PRIMARY KEY,"practiceId" text NOT NULL,"userId" text NOT NULL,"correctionId" text NOT NULL,kind text NOT NULL CHECK(kind IN ('APPROVED','REJECTED','WITHDRAWN','ACKNOWLEDGED')),reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId","correctionId",kind),FOREIGN KEY("practiceId","correctionId") REFERENCES "TimeCorrection"("practiceId",id));
CREATE UNIQUE INDEX time_correction_one_decision ON "TimeCorrectionEvent"("practiceId","correctionId") WHERE kind IN ('APPROVED','REJECTED','WITHDRAWN');
CREATE TABLE "TimeSheet"(id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"userId" text NOT NULL REFERENCES "User"(id),"from" text NOT NULL,through text NOT NULL CHECK(through>="from"),timezone text NOT NULL,state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','SUBMITTED','APPROVED')),version integer NOT NULL DEFAULT 1 CHECK(version>0),fingerprint text NOT NULL,snapshot jsonb NOT NULL,"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),"updatedAt" timestamp(3) NOT NULL,UNIQUE("practiceId",id));
CREATE INDEX "TimeSheet_practiceId_userId_from_idx" ON "TimeSheet"("practiceId","userId","from");
CREATE TABLE "TimeSheetEvent"(id text PRIMARY KEY,"practiceId" text NOT NULL,"userId" text NOT NULL,"sheetId" text NOT NULL,version integer NOT NULL,kind text NOT NULL CHECK(kind IN ('CREATE','SUBMIT','APPROVE','RETURN','REOPEN')),fingerprint text NOT NULL,snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId","sheetId",version),FOREIGN KEY("practiceId","sheetId") REFERENCES "TimeSheet"("practiceId",id));
CREATE FUNCTION is_timekeeping_manager(p text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=p AND m."userId"=current_setting('app.timekeeping_manager_id',true) AND m.active AND u.active AND (m."timekeepingManager" OR 'ADMIN'=ANY(m.roles::text[]))) $$;
CREATE FUNCTION time_sheet_open(p text,u text,s timestamp,e timestamp) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM "TimeSheet" t WHERE t."practiceId"=p AND t."userId"=u AND t.state='APPROVED' AND s<(((t.through::date+1)::text||' 00:00')::timestamp AT TIME ZONE t.timezone) AT TIME ZONE 'UTC' AND e>=((t."from"||' 00:00')::timestamp AT TIME ZONE t.timezone) AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'Reopen the approved timesheet before changing its source time';END IF;
END $$;
CREATE FUNCTION time_correction_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE c "TimeCorrection"; old_start timestamp;old_end timestamp; BEGIN
 SELECT * INTO c FROM "TimeCorrection" WHERE "practiceId"=NEW."practiceId" AND id=NEW."correctionId";
 IF c.id IS NULL OR NEW."userId"<>c."userId" THEN RAISE EXCEPTION 'Correction event must belong to its employee';END IF;
 IF NEW.kind IN ('APPROVED','REJECTED') AND (NOT is_timekeeping_manager(NEW."practiceId") OR NEW."actorId"<>current_setting('app.timekeeping_manager_id',true) OR NEW."actorId"=c."userId") THEN RAISE EXCEPTION 'An independent authorized manager must review this correction';END IF;
 IF NEW.kind IN ('WITHDRAWN','ACKNOWLEDGED') AND (NEW."actorId"<>c."userId" OR NEW."actorId"<>current_setting('app.time_clock_user_id',true)) THEN RAISE EXCEPTION 'Only the employee may withdraw or acknowledge';END IF;
 IF NEW.kind='ACKNOWLEDGED' AND NOT EXISTS(SELECT 1 FROM "TimeCorrectionEvent" WHERE "practiceId"=NEW."practiceId" AND "correctionId"=c.id AND kind='APPROVED') THEN RAISE EXCEPTION 'Only approved corrections can be acknowledged';END IF;
 IF NEW.kind='APPROVED' THEN
 PERFORM time_sheet_open(c."practiceId",c."userId",c."startedAt",c."endedAt");
 IF c."sessionId" IS NOT NULL THEN SELECT "startedAt",COALESCE("endedAt","lastPunchAt") INTO old_start,old_end FROM "TimeClockSession" WHERE "practiceId"=c."practiceId" AND id=c."sessionId";PERFORM time_sheet_open(c."practiceId",c."userId",old_start,old_end);END IF;
 IF c."supersedesId" IS NOT NULL THEN SELECT "startedAt","endedAt" INTO old_start,old_end FROM "TimeCorrection" WHERE "practiceId"=c."practiceId" AND id=c."supersedesId";PERFORM time_sheet_open(c."practiceId",c."userId",old_start,old_end);END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_correction_event_guard BEFORE INSERT ON "TimeCorrectionEvent" FOR EACH ROW EXECUTE FUNCTION time_correction_event_guard();
CREATE FUNCTION time_sheet_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Timesheets retain their review history';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF TG_OP='INSERT' THEN
 IF NEW.state<>'DRAFT' OR NEW.version<>1 THEN RAISE EXCEPTION 'Timesheets start as drafts';END IF;
 IF EXISTS(SELECT 1 FROM "TimeSheet" WHERE "practiceId"=NEW."practiceId" AND "userId"=NEW."userId" AND "from"<=NEW.through AND through>=NEW."from") THEN RAISE EXCEPTION 'Timesheet dates cannot overlap';END IF;
 ELSE
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."userId"<>OLD."userId" OR NEW."from"<>OLD."from" OR NEW.through<>OLD.through OR NEW.timezone<>OLD.timezone OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 OR NOT((OLD.state='DRAFT' AND NEW.state='SUBMITTED') OR (OLD.state='SUBMITTED' AND NEW.state IN ('APPROVED','DRAFT')) OR (OLD.state='APPROVED' AND NEW.state='DRAFT')) THEN RAISE EXCEPTION 'Timesheet identity is fixed; use a valid next-version transition';END IF;
 IF NEW.state='SUBMITTED' AND NEW."actorId"<>NEW."userId" THEN RAISE EXCEPTION 'The employee must submit their timesheet';END IF;
 IF NEW.state='APPROVED' OR OLD.state IN ('APPROVED','SUBMITTED') AND NEW.state='DRAFT' THEN
 IF NOT is_timekeeping_manager(NEW."practiceId") OR NEW."actorId"<>current_setting('app.timekeeping_manager_id',true) OR NEW."actorId"=NEW."userId" THEN RAISE EXCEPTION 'An independent manager must approve, return or reopen';END IF;END IF;
 IF NEW.state='APPROVED' AND NEW.through>=(clock_timestamp() AT TIME ZONE NEW.timezone)::date::text THEN RAISE EXCEPTION 'Only elapsed timesheet dates can be approved';END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_sheet_guard BEFORE INSERT OR UPDATE OR DELETE ON "TimeSheet" FOR EACH ROW EXECUTE FUNCTION time_sheet_guard();
CREATE FUNCTION time_sheet_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE k text;BEGIN
 k:=CASE WHEN NEW.version=1 THEN 'CREATE' WHEN NEW.state='SUBMITTED' THEN 'SUBMIT' WHEN NEW.state='APPROVED' THEN 'APPROVE' WHEN OLD.state='APPROVED' THEN 'REOPEN' ELSE 'RETURN' END;
 IF NOT EXISTS(SELECT 1 FROM "TimeSheetEvent" e WHERE e."practiceId"=NEW."practiceId" AND e."sheetId"=NEW.id AND e."userId"=NEW."userId" AND e.version=NEW.version AND e.kind=k AND e."actorId"=NEW."actorId" AND e.fingerprint=NEW.fingerprint) THEN RAISE EXCEPTION 'Timesheet changes require attributed immutable history';END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER time_sheet_history_guard AFTER INSERT OR UPDATE ON "TimeSheet" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION time_sheet_history_guard();
CREATE FUNCTION time_sheet_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "TimeSheet";BEGIN
 SELECT * INTO s FROM "TimeSheet" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sheetId";
 IF s.id IS NULL OR s."userId"<>NEW."userId" OR s.version<>NEW.version OR s.fingerprint<>NEW.fingerprint OR s."actorId"<>NEW."actorId" OR s.snapshot<>NEW.snapshot THEN RAISE EXCEPTION 'Timesheet event must preserve the reviewed current evidence';END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_sheet_event_guard BEFORE INSERT ON "TimeSheetEvent" FOR EACH ROW EXECUTE FUNCTION time_sheet_event_guard();
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['TimeCorrection','TimeCorrectionEvent','TimeSheet','TimeSheetEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY personal_timekeeping ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND ("userId"=current_setting(''app.time_clock_user_id'',true) OR is_timekeeping_manager("practiceId")) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.time_clock_user_id'',true) AND m.active AND u.active)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND ("userId"=current_setting(''app.time_clock_user_id'',true) OR is_timekeeping_manager("practiceId")))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF t<>'TimeSheet' THEN EXECUTE format('CREATE TRIGGER immutable_timekeeping_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;
 ALTER TABLE "TimekeepingOperation" ENABLE ROW LEVEL SECURITY;ALTER TABLE "TimekeepingOperation" FORCE ROW LEVEL SECURITY;
 CREATE POLICY personal_operation ON "TimekeepingOperation" USING("practiceId"=current_setting('app.tenant_id',true) AND "actorId"=current_setting('app.time_clock_user_id',true)) WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND "actorId"=current_setting('app.time_clock_user_id',true));
 CREATE POLICY portal_block ON "TimekeepingOperation" AS RESTRICTIVE USING(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL) WITH CHECK(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL);
 CREATE TRIGGER immutable_timekeeping_operation BEFORE UPDATE OR DELETE ON "TimekeepingOperation" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
 FOREACH t IN ARRAY ARRAY['TimeClockSession','TimeClockPunch'] LOOP EXECUTE format('CREATE POLICY timekeeping_manager_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND is_timekeeping_manager("practiceId"))',t);END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "TimekeepingOperation" TO iris_app;GRANT UPDATE ON "TimeSheet" TO iris_app; END IF;
END $$;
ALTER TABLE "TimeClockSession" ADD COLUMN "resolutionId" text,ADD FOREIGN KEY("practiceId","resolutionId") REFERENCES "TimeCorrection"("practiceId",id);
DROP INDEX time_clock_one_open_user;
CREATE UNIQUE INDEX time_clock_one_open_user ON "TimeClockSession"("userId") WHERE "endedAt" IS NULL AND "resolutionId" IS NULL;

CREATE OR REPLACE FUNCTION time_clock_session_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Time records cannot be deleted';END IF;
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF TG_OP='UPDATE' AND OLD."resolutionId" IS NULL AND NEW."resolutionId" IS NOT NULL THEN
  IF (to_jsonb(NEW)-'resolutionId')<>(to_jsonb(OLD)-'resolutionId') OR NOT is_timekeeping_manager(NEW."practiceId") OR NOT EXISTS(SELECT 1 FROM "TimeCorrection" c JOIN "TimeCorrectionEvent" e ON e."practiceId"=c."practiceId" AND e."correctionId"=c.id AND e.kind='APPROVED' WHERE c."practiceId"=NEW."practiceId" AND c.id=NEW."resolutionId" AND c."sessionId"=NEW.id AND c."userId"=NEW."userId") THEN RAISE EXCEPTION 'Only an approved correction can release its original open shift';END IF;RETURN NEW;
 END IF;
 IF NEW."resolutionId" IS NOT NULL THEN RAISE EXCEPTION 'Resolved originals retain their punch history';END IF;
 PERFORM time_sheet_open(NEW."practiceId",NEW."userId",NEW."startedAt",NEW."lastPunchAt");
 IF NEW."lastPunchAt">(clock_timestamp() AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'Future time punches are not permitted';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.version<>1 OR NEW.status<>'WORKING' OR NEW."lastPunchAt"<>NEW."startedAt" OR NEW."endedAt" IS NOT NULL THEN RAISE EXCEPTION 'A shift must start working at version one';END IF;
  IF NOT EXISTS(SELECT 1 FROM "StaffProfile" s WHERE s."practiceId"=NEW."practiceId" AND s.id=NEW."staffId" AND s."userId"=NEW."userId" AND s.active AND NEW."locationId"=ANY(s."locationIds")) THEN RAISE EXCEPTION 'Clock in requires your active linked staff profile and eligible location';END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."userId"<>OLD."userId" OR NEW."staffId"<>OLD."staffId" OR NEW."staffName"<>OLD."staffName" OR NEW."locationId"<>OLD."locationId" OR NEW."locationName"<>OLD."locationName" OR NEW.timezone<>OLD.timezone OR NEW."startedAt"<>OLD."startedAt" OR OLD.status='CLOSED' OR NEW.version<>OLD.version+1 OR NEW."lastPunchAt"<OLD."lastPunchAt" OR NOT ((OLD.status='WORKING' AND NEW.status IN ('BREAK','CLOSED')) OR (OLD.status='BREAK' AND NEW.status IN ('WORKING','CLOSED'))) THEN RAISE EXCEPTION 'Time state changed; use a valid next-version clock action';END IF;
 END IF;RETURN NEW;
END $$;
CREATE POLICY timekeeping_resolution_update ON "TimeClockSession" FOR UPDATE USING("practiceId"=current_setting('app.tenant_id',true) AND is_timekeeping_manager("practiceId")) WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND is_timekeeping_manager("practiceId") AND "resolutionId" IS NOT NULL);
CREATE OR REPLACE FUNCTION time_clock_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE k text;BEGIN
 IF TG_OP='UPDATE' AND OLD."resolutionId" IS NULL AND NEW."resolutionId" IS NOT NULL THEN RETURN NULL;END IF;
 k:=CASE WHEN TG_OP='INSERT' THEN 'CLOCK_IN' WHEN NEW.status='CLOSED' THEN 'CLOCK_OUT' WHEN NEW.status='BREAK' THEN 'BREAK_START' ELSE 'BREAK_END' END;
 IF NOT EXISTS(SELECT 1 FROM "TimeClockPunch" p WHERE p."practiceId"=NEW."practiceId" AND p."userId"=NEW."userId" AND p."sessionId"=NEW.id AND p.sequence=NEW.version AND p.kind=k AND p."occurredAt"=NEW."lastPunchAt") THEN RAISE EXCEPTION 'Every clock change requires its original attributed punch';END IF;RETURN NULL;
END $$;
CREATE FUNCTION time_correction_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE previous_end timestamp; b jsonb;bs timestamp;be timestamp;s "TimeClockSession";old "TimeCorrection";BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF NEW."endedAt">(clock_timestamp() AT TIME ZONE 'UTC') OR NEW."endedAt"-NEW."startedAt">interval '72 hours' THEN RAISE EXCEPTION 'Corrected shifts must be completed within the supported 72-hour span';END IF;
 IF NEW."sessionId" IS NOT NULL THEN SELECT * INTO s FROM "TimeClockSession" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sessionId" AND "userId"=NEW."userId";IF s.id IS NULL OR NEW."sourceKey"<>'SESSION:'||s.id OR NEW."locationId"<>s."locationId" THEN RAISE EXCEPTION 'Correction must preserve its original employee and location';END IF;END IF;
 IF NEW."supersedesId" IS NOT NULL THEN SELECT * INTO old FROM "TimeCorrection" WHERE "practiceId"=NEW."practiceId" AND id=NEW."supersedesId";IF old.id IS NULL OR old."userId"<>NEW."userId" OR old."sourceKey"<>NEW."sourceKey" THEN RAISE EXCEPTION 'Superseded correction must have the same source and employee';END IF;END IF;
 IF jsonb_typeof(NEW.breaks)<>'array' OR jsonb_array_length(NEW.breaks)>20 THEN RAISE EXCEPTION 'Use a bounded break interval array';END IF;
 previous_end:=NEW."startedAt";
 FOR b IN SELECT * FROM jsonb_array_elements(NEW.breaks) LOOP bs:=(b->>'startsAt')::timestamptz AT TIME ZONE 'UTC';be:=(b->>'endsAt')::timestamptz AT TIME ZONE 'UTC';IF bs IS NULL OR be IS NULL OR bs<previous_end OR be<=bs OR be>NEW."endedAt" THEN RAISE EXCEPTION 'Breaks must be ordered and contained in the corrected shift';END IF;previous_end:=be;END LOOP;RETURN NEW;
END $$;
CREATE TRIGGER time_correction_guard BEFORE INSERT ON "TimeCorrection" FOR EACH ROW EXECUTE FUNCTION time_correction_guard();
