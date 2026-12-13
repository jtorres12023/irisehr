ALTER TYPE "AppointmentStatus" ADD VALUE IF NOT EXISTS 'NO_SHOW';
ALTER TABLE "Appointment" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
CREATE TABLE "AppointmentRevision"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"appointmentId" TEXT NOT NULL,
 "version" INTEGER NOT NULL,"kind" TEXT NOT NULL,"before" JSONB,"after" JSONB NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,
 "operationKey" TEXT,"fingerprint" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","appointmentId","version"),UNIQUE("practiceId","operationKey"),
 FOREIGN KEY("practiceId","appointmentId","patientId") REFERENCES "Appointment"("practiceId","id","patientId")
);
INSERT INTO "AppointmentRevision"("id","practiceId","patientId","appointmentId","version","kind","after","reason","actorId","actorName") SELECT gen_random_uuid()::text,"practiceId","patientId",id,version,'BASELINE',to_jsonb(a),'Snapshot before revision tracking; earlier history remains in audit records','system','System migration' FROM "Appointment" a;
CREATE FUNCTION appointment_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Appointments retain revision history'; END IF;
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" THEN RAISE EXCEPTION 'Appointment identity is immutable'; END IF;
 NEW.version:=OLD.version+1;RETURN NEW;END $$;
CREATE FUNCTION record_appointment_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO "AppointmentRevision"("id","practiceId","patientId","appointmentId","version","kind","before","after","reason","actorId","actorName","operationKey","fingerprint") VALUES
 (gen_random_uuid()::text,NEW."practiceId",NEW."patientId",NEW.id,NEW.version,
 COALESCE(NULLIF(current_setting('app.appointment_kind',true),''),TG_OP),CASE WHEN TG_OP='INSERT' THEN NULL ELSE to_jsonb(OLD) END,to_jsonb(NEW),
 COALESCE(NULLIF(current_setting('app.appointment_reason',true),''),'System appointment update'),COALESCE(NULLIF(current_setting('app.appointment_actor',true),''),'system'),COALESCE(NULLIF(current_setting('app.appointment_name',true),''),'System'),NULLIF(current_setting('app.appointment_key',true),''),NULLIF(current_setting('app.appointment_fingerprint',true),''));
 RETURN NEW;END $$;
CREATE TRIGGER appointment_version BEFORE UPDATE OR DELETE ON "Appointment" FOR EACH ROW EXECUTE FUNCTION appointment_version_guard();
CREATE TRIGGER appointment_revision AFTER INSERT OR UPDATE ON "Appointment" FOR EACH ROW EXECUTE FUNCTION record_appointment_revision();
CREATE TRIGGER immutable_appointment_revision BEFORE UPDATE OR DELETE ON "AppointmentRevision" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TABLE "VisitClosure"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"encounterId" TEXT NOT NULL,"state" TEXT NOT NULL DEFAULT 'OPEN' CHECK("state" IN ('OPEN','CLOSED')),"version" INTEGER NOT NULL DEFAULT 1,"items" JSONB NOT NULL,"sourceFingerprint" TEXT NOT NULL,
 "closedAt" TIMESTAMP(3),"closedByName" TEXT,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","encounterId"),UNIQUE("practiceId","encounterId","patientId"),UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId","id","patientId")
);
CREATE TABLE "ClosureEvent"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"closureId" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"kind" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","closureId","patientId") REFERENCES "VisitClosure"("practiceId","id","patientId")
);
CREATE INDEX "ClosureEvent_practiceId_closureId_createdAt_idx" ON "ClosureEvent"("practiceId","closureId","createdAt");
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['AppointmentRevision','VisitClosure','ClosureEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "VisitClosure" TO iris_app; END IF;
END $$;
CREATE TRIGGER immutable_closure_event BEFORE UPDATE OR DELETE ON "ClosureEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION protect_visit_closure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW.version<>OLD.version+1 OR NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."encounterId"<>OLD."encounterId" OR NEW."createdAt"<>OLD."createdAt" THEN RAISE EXCEPTION 'Closure identity is immutable; changes require a new version'; END IF; RETURN NEW; END $$;
CREATE TRIGGER protect_visit_closure BEFORE UPDATE OR DELETE ON "VisitClosure" FOR EACH ROW EXECUTE FUNCTION protect_visit_closure();
