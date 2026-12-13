CREATE TABLE "StaffProfile" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"userId" TEXT,"displayName" TEXT NOT NULL,"active" BOOLEAN NOT NULL DEFAULT true,"functionIds" TEXT[] NOT NULL,"locationIds" TEXT[] NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","userId"), FOREIGN KEY("userId","practiceId") REFERENCES "Membership"("userId","practiceId")
);
CREATE TABLE "StaffFunction" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"name" TEXT NOT NULL,"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","name")
);
CREATE TABLE "CoverageAssignment" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"staffId" TEXT NOT NULL,"functionId" TEXT NOT NULL,"locationId" TEXT NOT NULL,"startsAt" TIMESTAMP(3) NOT NULL,"endsAt" TIMESTAMP(3) NOT NULL,"cancelled" BOOLEAN NOT NULL DEFAULT false,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("endsAt">"startsAt" AND "endsAt"-"startsAt"<=interval '24 hours'),UNIQUE("practiceId","id"),
 FOREIGN KEY("practiceId","staffId") REFERENCES "StaffProfile"("practiceId","id"),FOREIGN KEY("practiceId","functionId") REFERENCES "StaffFunction"("practiceId","id"),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId","id")
);
CREATE INDEX "CoverageAssignment_practiceId_startsAt_endsAt_idx" ON "CoverageAssignment"("practiceId","startsAt","endsAt");
CREATE TABLE "StaffingEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"entityId" TEXT NOT NULL,"kind" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey")
);
CREATE INDEX "StaffingEvent_practiceId_entityId_createdAt_idx" ON "StaffingEvent"("practiceId","entityId","createdAt");
CREATE FUNCTION protect_staffing_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Staffing identity is immutable; changes require a new version'; END IF;
 IF TG_TABLE_NAME='StaffProfile' AND to_jsonb(NEW)->'userId' IS DISTINCT FROM to_jsonb(OLD)->'userId' THEN RAISE EXCEPTION 'Linked staff identity is immutable'; END IF;
 RETURN NEW; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['StaffProfile','StaffFunction','CoverageAssignment','StaffingEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); IF t<>'StaffingEvent' THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF; END IF;
 IF t<>'StaffingEvent' THEN EXECUTE format('CREATE TRIGGER protect_staffing BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION protect_staffing_record()',t); END IF;
 END LOOP; END $$;
CREATE TRIGGER immutable_staffing_event BEFORE UPDATE OR DELETE ON "StaffingEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
-- Configurable starter duties only. Employment and coverage require explicit manager entry.
INSERT INTO "StaffFunction" ("id","practiceId","name","actorName","updatedAt")
 SELECT gen_random_uuid()::text,p.id,n,'System migration',CURRENT_TIMESTAMP FROM "Practice" p CROSS JOIN unnest(ARRAY['Check-in','Pretesting','Checkout','Optical','Billing','Office management','Optometrist']) n;
