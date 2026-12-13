DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['Location','Patient','Appointment','Encounter','Measurement','Addendum','Prescription','PrescriptionRelease','Document','AuditEvent','Job'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId" = current_setting(''app.tenant_id'', true)) WITH CHECK ("practiceId" = current_setting(''app.tenant_id'', true))', table_name);
  END LOOP;
END $$;

ALTER TABLE "Appointment" ADD CONSTRAINT appointment_location_fk FOREIGN KEY ("practiceId", "locationId") REFERENCES "Location" ("practiceId", "id");
ALTER TABLE "Appointment" ADD CONSTRAINT appointment_provider_fk FOREIGN KEY ("providerId", "practiceId") REFERENCES "Membership" ("userId", "practiceId");
ALTER TABLE "Encounter" ADD CONSTRAINT encounter_provider_fk FOREIGN KEY ("providerId", "practiceId") REFERENCES "Membership" ("userId", "practiceId");
ALTER TABLE "Prescription" ADD CONSTRAINT prescription_provider_fk FOREIGN KEY ("providerId", "practiceId") REFERENCES "Membership" ("userId", "practiceId");

CREATE FUNCTION prevent_signed_encounter_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'SIGNED' THEN
    RAISE EXCEPTION 'Signed encounters are immutable; use an addendum';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_signed_encounter BEFORE UPDATE OR DELETE ON "Encounter" FOR EACH ROW EXECUTE FUNCTION prevent_signed_encounter_change();

CREATE FUNCTION prevent_signed_measurement_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE encounter_status text;
BEGIN
  SELECT status::text INTO encounter_status FROM "Encounter" WHERE id = COALESCE(NEW."encounterId", OLD."encounterId") FOR UPDATE;
  IF encounter_status = 'SIGNED' THEN RAISE EXCEPTION 'Signed measurements are immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_signed_measurement BEFORE INSERT OR UPDATE OR DELETE ON "Measurement" FOR EACH ROW EXECUTE FUNCTION prevent_signed_measurement_change();

CREATE FUNCTION prevent_record_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'This record is append-only'; END $$;
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_addendum BEFORE UPDATE OR DELETE ON "Addendum" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_prescription BEFORE UPDATE OR DELETE ON "Prescription" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_release BEFORE UPDATE OR DELETE ON "PrescriptionRelease" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();

-- The deployment owner provisions the runtime role separately. Never use the owner URL in the app.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'iris_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO iris_app;
    REVOKE ALL ON "_prisma_migrations" FROM iris_app;
    REVOKE DELETE ON "Patient", "Encounter", "Measurement", "Prescription", "PrescriptionRelease", "Addendum", "AuditEvent", "Document" FROM iris_app;
    REVOKE UPDATE ON "Prescription", "PrescriptionRelease", "Addendum", "AuditEvent" FROM iris_app;
  END IF;
END $$;
