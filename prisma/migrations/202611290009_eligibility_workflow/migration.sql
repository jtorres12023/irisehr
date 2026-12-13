CREATE UNIQUE INDEX "Appointment_practiceId_id_patientId_key" ON "Appointment"("practiceId","id","patientId");
CREATE UNIQUE INDEX "InsuranceEvidence_practiceId_id_patientId_key" ON "InsuranceEvidence"("practiceId","id","patientId");
CREATE TABLE "EligibilityRequest" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"policyId" TEXT NOT NULL,"appointmentId" TEXT,
 "idempotencyKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"adapterId" TEXT NOT NULL,"environment" TEXT NOT NULL CHECK("environment"='SANDBOX'),
 "snapshot" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"retryOfId" TEXT,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","idempotencyKey"),
 FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),
 FOREIGN KEY("practiceId","policyId","patientId") REFERENCES "InsurancePolicy"("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","appointmentId","patientId") REFERENCES "Appointment"("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","retryOfId","patientId") REFERENCES "EligibilityRequest"("practiceId","id","patientId")
);
CREATE INDEX "EligibilityRequest_practiceId_patientId_createdAt_idx" ON "EligibilityRequest"("practiceId","patientId","createdAt");
CREATE TABLE "EligibilityResult" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"requestId" TEXT NOT NULL UNIQUE,
 "outcome" TEXT NOT NULL CHECK("outcome" IN ('RESPONSE','ERROR','REJECTED')),"rawPayload" TEXT NOT NULL,"normalized" JSONB,
 "errorCode" TEXT,"errorMessage" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","requestId","patientId") REFERENCES "EligibilityRequest"("practiceId","id","patientId")
);
CREATE TABLE "EligibilityReview" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"resultId" TEXT NOT NULL UNIQUE,
 "decision" TEXT NOT NULL CHECK("decision" IN ('ACCEPT','DISMISS')),"note" TEXT NOT NULL,"evidenceId" TEXT UNIQUE,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","resultId","patientId") REFERENCES "EligibilityResult"("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","evidenceId","patientId") REFERENCES "InsuranceEvidence"("practiceId","id","patientId"),
 CHECK(("decision"='ACCEPT' AND "evidenceId" IS NOT NULL) OR ("decision"='DISMISS' AND "evidenceId" IS NULL))
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['EligibilityRequest','EligibilityResult','EligibilityReview'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
END $$;

CREATE UNIQUE INDEX "EligibilityResult_practiceId_requestId_patientId_key" ON "EligibilityResult"("practiceId","requestId","patientId");
CREATE UNIQUE INDEX "EligibilityReview_practiceId_resultId_patientId_key" ON "EligibilityReview"("practiceId","resultId","patientId");
CREATE UNIQUE INDEX "EligibilityReview_practiceId_evidenceId_patientId_key" ON "EligibilityReview"("practiceId","evidenceId","patientId");
