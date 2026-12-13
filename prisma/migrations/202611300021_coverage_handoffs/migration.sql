CREATE TABLE "CoverageTeam" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"coverageId" TEXT NOT NULL,"providerId" TEXT,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","coverageId"),FOREIGN KEY("practiceId","coverageId") REFERENCES "CoverageAssignment"("practiceId","id"),FOREIGN KEY("providerId","practiceId") REFERENCES "Membership"("userId","practiceId")
);
CREATE TABLE "CoverageBreak" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"coverageId" TEXT NOT NULL,"reliefId" TEXT,"startsAt" TIMESTAMP(3) NOT NULL,"endsAt" TIMESTAMP(3) NOT NULL,"cancelled" BOOLEAN NOT NULL DEFAULT false,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),FOREIGN KEY("practiceId","coverageId") REFERENCES "CoverageAssignment"("practiceId","id"),FOREIGN KEY("practiceId","reliefId") REFERENCES "CoverageAssignment"("practiceId","id"),CHECK("endsAt">"startsAt" AND "endsAt"-"startsAt"<=interval '4 hours'),CHECK("reliefId" IS NULL OR "reliefId"<>"coverageId")
);
CREATE INDEX "CoverageBreak_practiceId_startsAt_endsAt_idx" ON "CoverageBreak"("practiceId","startsAt","endsAt");
CREATE TABLE "CoverageTarget" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"functionId" TEXT NOT NULL,"locationId" TEXT NOT NULL,"weekday" INTEGER NOT NULL CHECK("weekday" BETWEEN 0 AND 6),"startTime" TEXT NOT NULL,"endTime" TEXT NOT NULL,"minimum" INTEGER NOT NULL CHECK("minimum" BETWEEN 1 AND 20),"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),FOREIGN KEY("practiceId","functionId") REFERENCES "StaffFunction"("practiceId","id"),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId","id"),CHECK("endTime">"startTime")
);
CREATE FUNCTION protect_capacity_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Coverage history is retained; changes require a new version'; END IF;
 IF TG_TABLE_NAME IN ('CoverageTeam','CoverageBreak') THEN IF NEW."coverageId"<>OLD."coverageId" THEN RAISE EXCEPTION 'Source coverage is immutable'; END IF; END IF;
 RETURN NEW; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['CoverageTeam','CoverageBreak','CoverageTarget'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO iris_app',t); END IF;
 EXECUTE format('CREATE TRIGGER protect_capacity BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION protect_capacity_record()',t);
 END LOOP; END $$;
