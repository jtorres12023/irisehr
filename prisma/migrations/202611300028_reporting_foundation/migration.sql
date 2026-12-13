CREATE TABLE "ReportRun" (
 id text PRIMARY KEY,
 "practiceId" text NOT NULL REFERENCES "Practice"(id),
 "actorId" text NOT NULL REFERENCES "User"(id),
 "actorName" text NOT NULL,
 title text NOT NULL CHECK(length(title) BETWEEN 3 AND 120),
 "metricKeys" text[] NOT NULL CHECK(cardinality("metricKeys") BETWEEN 1 AND 4),
 filters jsonb NOT NULL,
 snapshot jsonb NOT NULL,
 "sourceFingerprint" text NOT NULL,
 "operationKey" text NOT NULL,
 fingerprint text NOT NULL,
 "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),UNIQUE("practiceId","actorId","operationKey")
);
CREATE INDEX "ReportRun_practiceId_actorId_createdAt_idx" ON "ReportRun"("practiceId","actorId","createdAt");
CREATE TRIGGER immutable_report_run BEFORE UPDATE OR DELETE ON "ReportRun" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
ALTER TABLE "ReportRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReportRun" FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_owner_isolation ON "ReportRun"
 USING("practiceId"=current_setting('app.tenant_id',true) AND "actorId"=current_setting('app.report_user_id',true))
 WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND "actorId"=current_setting('app.report_user_id',true));
CREATE POLICY portal_block ON "ReportRun" AS RESTRICTIVE
 USING(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL)
 WITH CHECK(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL);
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "ReportRun" TO iris_app;END IF;END $$;
