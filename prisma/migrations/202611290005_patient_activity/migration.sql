ALTER TABLE "Patient" ADD COLUMN "demographicsVersion" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "PatientDetailsRevision" (
  "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "patientId" TEXT NOT NULL,
  "version" INTEGER NOT NULL, "before" JSONB NOT NULL, "after" JSONB NOT NULL,
  "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("practiceId", "patientId") REFERENCES "Patient" ("practiceId", "id")
);
CREATE UNIQUE INDEX "PatientDetailsRevision_practiceId_patientId_version_key" ON "PatientDetailsRevision"("practiceId", "patientId", "version");
CREATE INDEX "PatientDetailsRevision_practiceId_patientId_createdAt_idx" ON "PatientDetailsRevision"("practiceId", "patientId", "createdAt");
CREATE UNIQUE INDEX "AuditEvent_practiceId_id_key" ON "AuditEvent"("practiceId", "id");
CREATE TABLE "PatientActivityLink" (
  "eventId" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "patientId" TEXT NOT NULL,
  FOREIGN KEY ("practiceId", "eventId") REFERENCES "AuditEvent" ("practiceId", "id"),
  FOREIGN KEY ("practiceId", "patientId") REFERENCES "Patient" ("practiceId", "id")
);
CREATE INDEX "PatientActivityLink_practiceId_patientId_idx" ON "PatientActivityLink"("practiceId", "patientId");
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['PatientDetailsRevision', 'PatientActivityLink'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId" = current_setting(''app.tenant_id'', true)) WITH CHECK ("practiceId" = current_setting(''app.tenant_id'', true))', t);
    EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'iris_app') THEN
      EXECUTE format('REVOKE ALL ON %I FROM iris_app', t);
      EXECUTE format('GRANT SELECT, INSERT ON %I TO iris_app', t);
    END IF;
  END LOOP;
END $$;
-- Resolve associations within the event's practice; never infer them from free-text details.
CREATE FUNCTION audit_patient(p text, kind text, record_id text) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE patient_id text;
BEGIN
  CASE kind
    WHEN 'Patient' THEN SELECT id INTO patient_id FROM "Patient" WHERE "practiceId"=p AND id=record_id;
    WHEN 'Encounter' THEN SELECT "patientId" INTO patient_id FROM "Encounter" WHERE "practiceId"=p AND id=record_id;
    WHEN 'Appointment' THEN SELECT "patientId" INTO patient_id FROM "Appointment" WHERE "practiceId"=p AND id=record_id;
    WHEN 'Prescription' THEN SELECT "patientId" INTO patient_id FROM "Prescription" WHERE "practiceId"=p AND id=record_id;
    WHEN 'Document' THEN SELECT "patientId" INTO patient_id FROM "Document" WHERE "practiceId"=p AND id=record_id;
    WHEN 'RefractionRecord' THEN SELECT "patientId" INTO patient_id FROM "RefractionRecord" WHERE "practiceId"=p AND id=record_id;
    WHEN 'InstrumentImport' THEN SELECT "patientId" INTO patient_id FROM "RefractionRecord" WHERE "practiceId"=p AND "importId"=record_id;
    ELSE RETURN NULL;
  END CASE;
  RETURN patient_id;
END $$;
CREATE FUNCTION link_patient_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE patient_id text;
BEGIN
  patient_id := audit_patient(NEW."practiceId", NEW."entityType", NEW."entityId");
  IF patient_id IS NOT NULL THEN
    INSERT INTO "PatientActivityLink" ("eventId", "practiceId", "patientId") VALUES (NEW.id, NEW."practiceId", patient_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER link_patient_activity AFTER INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION link_patient_audit();
-- Index old events without modifying the append-only audit evidence.
INSERT INTO "PatientActivityLink" ("eventId", "practiceId", "patientId")
SELECT id, "practiceId", patient_id FROM (
  SELECT id, "practiceId", audit_patient("practiceId", "entityType", "entityId") AS patient_id FROM "AuditEvent"
) associated WHERE patient_id IS NOT NULL;
