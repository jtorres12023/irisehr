CREATE TABLE "TimePayPolicy"(
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"userId" text NOT NULL REFERENCES "User"(id),version integer NOT NULL CHECK(version>0),
 "effectiveAt" timestamp(3) NOT NULL,"anchorAt" timestamp(3) NOT NULL,timezone text NOT NULL,"employerName" text NOT NULL CHECK(length("employerName") BETWEEN 2 AND 120),
 "scopeConfirmed" boolean NOT NULL,"locationIds" text[] NOT NULL CHECK(cardinality("locationIds") BETWEEN 1 AND 500),
 eligibility text NOT NULL CHECK(eligibility IN ('ELIGIBLE','EXEMPT','UNKNOWN','UNSUPPORTED')),
 "breakTreatment" text NOT NULL CHECK("breakTreatment" IN ('PAID','UNPAID','UNREVIEWED')),"warningHours" integer NOT NULL CHECK("warningHours" BETWEEN 1 AND 40),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
 UNIQUE("practiceId",id),UNIQUE("practiceId","userId",version),FOREIGN KEY("practiceId","userId") REFERENCES "Membership"("practiceId","userId")
);
CREATE INDEX "TimePayPolicy_practiceId_userId_effectiveAt_idx" ON "TimePayPolicy"("practiceId","userId","effectiveAt");
ALTER TABLE "TimePayPolicy" ENABLE ROW LEVEL SECURITY;ALTER TABLE "TimePayPolicy" FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_read ON "TimePayPolicy" FOR SELECT USING("practiceId"=current_setting('app.tenant_id',true) AND ("userId"=current_setting('app.time_clock_user_id',true) OR is_timekeeping_manager("practiceId")) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"="TimePayPolicy"."practiceId" AND m."userId"=current_setting('app.time_clock_user_id',true) AND m.active AND u.active));
CREATE POLICY policy_write ON "TimePayPolicy" FOR INSERT WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND is_timekeeping_manager("practiceId") AND "actorId"=current_setting('app.timekeeping_manager_id',true));
CREATE POLICY portal_block ON "TimePayPolicy" AS RESTRICTIVE USING(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL) WITH CHECK(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL);
CREATE TRIGGER immutable_pay_policy BEFORE UPDATE OR DELETE ON "TimePayPolicy" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION time_pay_policy_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE v integer;n timestamp;prior_anchor timestamp;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':pay-time'));
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF NOT is_timekeeping_manager(NEW."practiceId") OR NEW."actorId"<>current_setting('app.timekeeping_manager_id',true) THEN RAISE EXCEPTION 'Reviewed manager authority is required for pay-hour policies';END IF;
 SELECT COALESCE(max(version),0) INTO v FROM "TimePayPolicy" WHERE "practiceId"=NEW."practiceId" AND "userId"=NEW."userId";
 IF NEW.version<>v+1 THEN RAISE EXCEPTION 'Pay-hour policy changed; use the next reviewed version';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone) OR mod(extract(epoch FROM (NEW."effectiveAt"-NEW."anchorAt")),604800)<>0 THEN RAISE EXCEPTION 'Policy must start at an explicit fixed 168-hour workweek boundary';END IF;
 SELECT p."anchorAt" INTO prior_anchor FROM "TimePayPolicy" p WHERE p."practiceId"=NEW."practiceId" AND p."userId"=NEW."userId" AND p."effectiveAt"<NEW."effectiveAt" ORDER BY p."effectiveAt" DESC,p.version DESC LIMIT 1;
 IF prior_anchor IS NOT NULL AND mod(extract(epoch FROM (NEW."effectiveAt"-prior_anchor)),604800)<>0 THEN RAISE EXCEPTION 'Policy changes must preserve complete prior workweeks';END IF;
 IF EXISTS(SELECT 1 FROM "TimePayPolicy" p WHERE p."practiceId"=NEW."practiceId" AND p."userId"=NEW."userId" AND p."effectiveAt">NEW."effectiveAt" AND mod(extract(epoch FROM (p."effectiveAt"-NEW."anchorAt")),604800)<>0) THEN RAISE EXCEPTION 'Policy changes must preserve complete later workweeks';END IF;
 IF EXISTS(SELECT 1 FROM unnest(NEW."locationIds") l WHERE NOT EXISTS(SELECT 1 FROM "Location" x WHERE x."practiceId"=NEW."practiceId" AND x.id=l)) OR cardinality(NEW."locationIds")<>(SELECT count(DISTINCT x) FROM unnest(NEW."locationIds") x) THEN RAISE EXCEPTION 'Choose unique locations within this practice';END IF;
 SELECT min("effectiveAt") INTO n FROM "TimePayPolicy" WHERE "practiceId"=NEW."practiceId" AND "userId"=NEW."userId" AND "effectiveAt">NEW."effectiveAt";
 PERFORM time_sheet_open(NEW."practiceId",NEW."userId",NEW."effectiveAt",COALESCE(n,'9999-01-01'::timestamp)-interval '1 millisecond');
 RETURN NEW;
END $$;
CREATE TRIGGER time_pay_policy_guard BEFORE INSERT ON "TimePayPolicy" FOR EACH ROW EXECUTE FUNCTION time_pay_policy_guard();
-- Complete workweeks are dependencies even when the sheet covers only a few of their dates.
CREATE OR REPLACE FUNCTION time_sheet_open(p text,u text,s timestamp,e timestamp) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM "TimeSheet" t WHERE t."practiceId"=p AND t."userId"=u AND t.state='APPROVED' AND (
 (s<(((t.through::date+1)::text||' 00:00')::timestamp AT TIME ZONE t.timezone) AT TIME ZONE 'UTC' AND e>=((t."from"||' 00:00')::timestamp AT TIME ZONE t.timezone) AT TIME ZONE 'UTC') OR
 EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(t.snapshot->'overtime'->'weeks','[]'::jsonb)) w WHERE s<(w->>'endsAt')::timestamptz AT TIME ZONE 'UTC' AND e>=(w->>'startsAt')::timestamptz AT TIME ZONE 'UTC')
 )) THEN RAISE EXCEPTION 'Reopen the approved timesheet before changing its source time or dependent workweek';END IF;
END $$;
CREATE OR REPLACE FUNCTION time_sheet_review_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND NEW.state='SUBMITTED' THEN
 IF NEW."actorId"<>current_setting('app.time_clock_user_id',true) OR NEW.fingerprint !~ '^[a-f0-9]{64}$' OR NEW.snapshot->>'fingerprint' IS DISTINCT FROM NEW.fingerprint OR COALESCE(NEW.snapshot->>'schemaVersion','') NOT IN ('1','2','3') OR NEW.snapshot->>'practiceId' IS DISTINCT FROM NEW."practiceId" OR NEW.snapshot->>'userId' IS DISTINCT FROM NEW."userId" OR NEW.snapshot->'window'->>'from' IS DISTINCT FROM NEW."from" OR NEW.snapshot->'window'->>'through' IS DISTINCT FROM NEW.through OR jsonb_array_length(NEW.snapshot->'issues')<>0 THEN RAISE EXCEPTION 'Employee submission requires complete reviewed source evidence';END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.state='APPROVED' AND (NEW.fingerprint<>OLD.fingerprint OR NEW.snapshot<>OLD.snapshot OR NEW.fingerprint='') THEN RAISE EXCEPTION 'Approval must retain the exact employee-submitted evidence';END IF;RETURN NEW;
END $$;
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "TimePayPolicy" TO iris_app;END IF;END $$;
