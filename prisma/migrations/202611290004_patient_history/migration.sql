ALTER TABLE "Patient" ADD COLUMN "history" JSONB NOT NULL DEFAULT '{}', ADD COLUMN "historyVersion" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "PatientHistoryRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "practiceId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "section" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "reviewerName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientHistoryRevision_patient_fk" FOREIGN KEY ("practiceId", "patientId") REFERENCES "Patient" ("practiceId", "id")
);
CREATE UNIQUE INDEX "PatientHistoryRevision_practiceId_patientId_version_key" ON "PatientHistoryRevision"("practiceId", "patientId", "version");
CREATE INDEX "PatientHistoryRevision_practiceId_patientId_createdAt_idx" ON "PatientHistoryRevision"("practiceId", "patientId", "createdAt");
ALTER TABLE "PatientHistoryRevision" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PatientHistoryRevision" FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_isolation ON "PatientHistoryRevision" USING ("practiceId" = current_setting('app.tenant_id', true)) WITH CHECK ("practiceId" = current_setting('app.tenant_id', true));
CREATE TRIGGER immutable_patient_history BEFORE UPDATE OR DELETE ON "PatientHistoryRevision" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'iris_app') THEN
    REVOKE ALL ON "PatientHistoryRevision" FROM iris_app;
    GRANT SELECT, INSERT ON "PatientHistoryRevision" TO iris_app;
  END IF;
END $$;
