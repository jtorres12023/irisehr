ALTER TABLE "Encounter" ADD COLUMN "clinicalOn" date,ADD COLUMN "demoImport" jsonb;
CREATE FUNCTION protect_demo_encounter_origin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND (NEW."clinicalOn" IS DISTINCT FROM OLD."clinicalOn" OR NEW."demoImport" IS DISTINCT FROM OLD."demoImport") THEN RAISE EXCEPTION 'Recorded visit date and import provenance are immutable';END IF;
 IF TG_OP='INSERT' AND NEW."demoImport" IS NOT NULL THEN
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls)) THEN RAISE EXCEPTION 'Demo import provenance requires owner tooling';END IF;
  IF NEW."clinicalOn" IS NULL OR jsonb_typeof(NEW."demoImport")<>'object' OR NEW."demoImport"->>'kind' IS DISTINCT FROM 'AUTOMATED_FICTIONAL' OR NOT(NEW."demoImport"?'datasetId' AND NEW."demoImport"?'importedAt') THEN RAISE EXCEPTION 'Explicit fictional import provenance and visit date required';END IF;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER protect_demo_encounter_origin BEFORE INSERT OR UPDATE ON "Encounter" FOR EACH ROW EXECUTE FUNCTION protect_demo_encounter_origin();
CREATE TABLE "DemoRecordAdvance"(id text PRIMARY KEY,"claimId" text NOT NULL REFERENCES "DemoOwnedRecord"(id),"datasetId" text NOT NULL REFERENCES "DemoDataset"(id),revision integer NOT NULL CHECK(revision>0),"beforeFingerprint" text NOT NULL CHECK(length("beforeFingerprint")=64),"afterFingerprint" text NOT NULL CHECK(length("afterFingerprint")=64),reason text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("claimId",revision));
CREATE INDEX "DemoRecordAdvance_datasetId_idx" ON "DemoRecordAdvance"("datasetId");
CREATE FUNCTION guard_demo_advance() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE prior text;rev integer;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('demo-claim:'||NEW."claimId"));
 SELECT "afterFingerprint",revision INTO prior,rev FROM "DemoRecordAdvance" WHERE "claimId"=NEW."claimId" ORDER BY revision DESC LIMIT 1;
 IF prior IS NULL THEN SELECT "seedFingerprint" INTO prior FROM "DemoOwnedRecord" WHERE id=NEW."claimId";rev:=0;END IF;
 IF NEW.revision<>rev+1 OR NEW."beforeFingerprint"<>prior OR NEW."afterFingerprint"=prior THEN RAISE EXCEPTION 'Ownership advancement requires the exact previous fingerprint and next revision';END IF;RETURN NEW;END $$;
CREATE TRIGGER guard_demo_advance BEFORE INSERT ON "DemoRecordAdvance" FOR EACH ROW EXECUTE FUNCTION guard_demo_advance();
CREATE TRIGGER immutable_demo_advance BEFORE UPDATE OR DELETE ON "DemoRecordAdvance" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
ALTER TABLE "DemoRecordAdvance" ENABLE ROW LEVEL SECURITY;ALTER TABLE "DemoRecordAdvance" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON "DemoRecordAdvance" FROM iris_app;
