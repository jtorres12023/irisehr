ALTER TABLE "Patient" ADD COLUMN "insuranceStatus" TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK("insuranceStatus" IN ('UNKNOWN','POLICIES','SELF_PAY','NONE_REPORTED')),
 ADD COLUMN "insuranceVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Appointment" ADD COLUMN "insuranceRequirements" JSONB NOT NULL DEFAULT '{}';
CREATE TABLE "InsurancePolicy" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "patientId" TEXT NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
 "data" JSONB NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id","patientId"), FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE INDEX "InsurancePolicy_practiceId_patientId_idx" ON "InsurancePolicy"("practiceId","patientId");
CREATE TABLE "InsuranceRevision" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"policyId" TEXT,
 "workspaceVersion" INTEGER NOT NULL,"before" JSONB NOT NULL,"after" JSONB NOT NULL,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","patientId","workspaceVersion"), FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE TABLE "InsuranceEvidence" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"policyId" TEXT NOT NULL,
 "policyVersion" INTEGER NOT NULL,"demographicsVersion" INTEGER NOT NULL,"workspaceVersion" INTEGER NOT NULL,
 "kind" TEXT NOT NULL CHECK("kind" IN ('VERIFICATION','AUTHORIZATION','VOID')),"payload" JSONB NOT NULL,"policySnapshot" JSONB NOT NULL,
 "documentIds" TEXT[] NOT NULL,"supersedesId" TEXT UNIQUE,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","patientId","workspaceVersion"), FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),
 FOREIGN KEY("practiceId","policyId","patientId") REFERENCES "InsurancePolicy"("practiceId","id","patientId")
);
CREATE INDEX "InsuranceEvidence_practiceId_patientId_idx" ON "InsuranceEvidence"("practiceId","patientId");
ALTER TABLE "Document" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'CLINICAL' CHECK("category" IN ('CLINICAL','INSURANCE')),
 ADD COLUMN "insurancePurpose" TEXT CHECK("insurancePurpose" IN ('CARD_FRONT','CARD_BACK','BENEFITS','AUTHORIZATION','OTHER')),
 ADD COLUMN "insurancePolicyId" TEXT,
 ADD FOREIGN KEY("practiceId","insurancePolicyId","patientId") REFERENCES "InsurancePolicy"("practiceId","id","patientId");
ALTER TABLE "Document" ADD CONSTRAINT insurance_document_scope CHECK(
 ("category"='CLINICAL' AND "insurancePurpose" IS NULL AND "insurancePolicyId" IS NULL) OR
 ("category"='INSURANCE' AND "insurancePurpose" IS NOT NULL AND "insurancePolicyId" IS NOT NULL));
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['InsurancePolicy','InsuranceRevision','InsuranceEvidence'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "InsurancePolicy" TO iris_app; END IF;
END $$;
CREATE TRIGGER immutable_insurance_revision BEFORE UPDATE OR DELETE ON "InsuranceRevision" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_insurance_evidence BEFORE UPDATE OR DELETE ON "InsuranceEvidence" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION protect_document_classification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."category" IS DISTINCT FROM OLD."category" OR NEW."insurancePolicyId" IS DISTINCT FROM OLD."insurancePolicyId" OR NEW."insurancePurpose" IS DISTINCT FROM OLD."insurancePurpose" THEN
 RAISE EXCEPTION 'Document classification and insurance association are immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER immutable_document_classification BEFORE UPDATE ON "Document" FOR EACH ROW EXECUTE FUNCTION protect_document_classification();
