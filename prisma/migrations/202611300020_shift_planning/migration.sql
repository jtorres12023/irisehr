CREATE TABLE "ShiftTemplate" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"name" TEXT NOT NULL,"functionId" TEXT NOT NULL,"locationId" TEXT NOT NULL,"weekdays" INTEGER[] NOT NULL,"startTime" TEXT NOT NULL,"endTime" TEXT NOT NULL,"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","name"),FOREIGN KEY("practiceId","functionId") REFERENCES "StaffFunction"("practiceId","id"),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId","id")
);
CREATE TABLE "StaffRoster" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"weekOn" TEXT NOT NULL,"draft" JSONB NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"publishedRevision" INTEGER NOT NULL DEFAULT 0,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","weekOn"),CHECK("publishedRevision">=0)
);
CREATE TABLE "RosterPublication" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"rosterId" TEXT NOT NULL,"revision" INTEGER NOT NULL,"snapshot" JSONB NOT NULL,"sourceFingerprint" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","rosterId","revision"),FOREIGN KEY("practiceId","rosterId") REFERENCES "StaffRoster"("practiceId","id")
);
ALTER TABLE "CoverageAssignment" ADD COLUMN "rosterId" TEXT,ADD COLUMN "shiftKey" TEXT,
 ADD CONSTRAINT coverage_roster_fk FOREIGN KEY("practiceId","rosterId") REFERENCES "StaffRoster"("practiceId","id"),ADD CONSTRAINT coverage_roster_key CHECK(("rosterId" IS NULL)=("shiftKey" IS NULL));
CREATE UNIQUE INDEX "CoverageAssignment_practiceId_rosterId_shiftKey_key" ON "CoverageAssignment"("practiceId","rosterId","shiftKey");
CREATE TABLE "StaffAvailability" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"staffId" TEXT NOT NULL,"startsAt" TIMESTAMP(3) NOT NULL,"endsAt" TIMESTAMP(3) NOT NULL,"kind" TEXT NOT NULL CHECK("kind" IN ('AVAILABLE','UNAVAILABLE')),"cancelled" BOOLEAN NOT NULL DEFAULT false,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),FOREIGN KEY("practiceId","staffId") REFERENCES "StaffProfile"("practiceId","id"),CHECK("endsAt">"startsAt")
);
CREATE TABLE "StaffLeave" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"staffId" TEXT NOT NULL,"startsAt" TIMESTAMP(3) NOT NULL,"endsAt" TIMESTAMP(3) NOT NULL,"status" TEXT NOT NULL DEFAULT 'REQUESTED' CHECK("status" IN ('REQUESTED','APPROVED','REJECTED','WITHDRAWN','CANCELLED')),"requestNote" TEXT NOT NULL,"decisionReason" TEXT NOT NULL DEFAULT '',"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),FOREIGN KEY("practiceId","staffId") REFERENCES "StaffProfile"("practiceId","id"),CHECK("endsAt">"startsAt")
);
CREATE INDEX "StaffAvailability_practiceId_staffId_startsAt_idx" ON "StaffAvailability"("practiceId","staffId","startsAt");
CREATE INDEX "StaffLeave_practiceId_staffId_startsAt_idx" ON "StaffLeave"("practiceId","staffId","startsAt");
CREATE FUNCTION protect_planning_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Planning identity is immutable; changes require a new version'; END IF;
 IF TG_TABLE_NAME='StaffRoster' THEN IF (NEW."weekOn"<>OLD."weekOn" OR NEW."publishedRevision"<OLD."publishedRevision" OR NEW."publishedRevision">OLD."publishedRevision"+1) THEN RAISE EXCEPTION 'Roster week and publication order are protected'; END IF; END IF;
 IF TG_TABLE_NAME IN ('StaffAvailability','StaffLeave') THEN IF NEW."staffId"<>OLD."staffId" THEN RAISE EXCEPTION 'Staff identity is immutable'; END IF; END IF;
 IF TG_TABLE_NAME='StaffLeave' THEN IF (NEW."startsAt"<>OLD."startsAt" OR NEW."endsAt"<>OLD."endsAt" OR NEW."requestNote"<>OLD."requestNote") THEN RAISE EXCEPTION 'Leave request evidence is immutable; withdraw and replace'; END IF; END IF;
 RETURN NEW; END $$;
CREATE FUNCTION protect_coverage_roster_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."rosterId" IS DISTINCT FROM OLD."rosterId" OR NEW."shiftKey" IS DISTINCT FROM OLD."shiftKey" THEN RAISE EXCEPTION 'Coverage roster linkage is immutable'; END IF;RETURN NEW; END $$;
CREATE TRIGGER protect_coverage_roster_link BEFORE UPDATE ON "CoverageAssignment" FOR EACH ROW EXECUTE FUNCTION protect_coverage_roster_link();
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['ShiftTemplate','StaffRoster','RosterPublication','StaffAvailability','StaffLeave'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);IF t<>'RosterPublication' THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF; END IF;
 IF t<>'RosterPublication' THEN EXECUTE format('CREATE TRIGGER protect_planning BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION protect_planning_record()',t); END IF;
 END LOOP; END $$;
CREATE TRIGGER immutable_roster_publication BEFORE UPDATE OR DELETE ON "RosterPublication" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
