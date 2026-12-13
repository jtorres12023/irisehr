CREATE TABLE "PrescriptionCorrection"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"prescriptionId" text NOT NULL,"replacementId" text,kind text NOT NULL CHECK(kind IN ('VOID','REPLACE')),reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 2000),"basisFingerprint" text NOT NULL CHECK("basisFingerprint" ~ '^[a-f0-9]{64}$'),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),UNIQUE("practiceId","prescriptionId"),UNIQUE("practiceId","replacementId"),FOREIGN KEY("practiceId","prescriptionId") REFERENCES "Prescription"("practiceId",id),FOREIGN KEY("practiceId","replacementId") REFERENCES "Prescription"("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),CHECK((kind='REPLACE')=("replacementId" IS NOT NULL)));
CREATE INDEX "PrescriptionCorrection_practiceId_patientId_idx" ON "PrescriptionCorrection"("practiceId","patientId");
CREATE TABLE "PrescriptionDisposition"(id text PRIMARY KEY,"practiceId" text NOT NULL,"prescriptionId" text NOT NULL,"replacementId" text,kind text NOT NULL,UNIQUE("practiceId","prescriptionId"),FOREIGN KEY("practiceId",id) REFERENCES "PrescriptionCorrection"("practiceId",id));
CREATE TABLE "PrescriptionCorrectionOperation"(id text PRIMARY KEY,"practiceId" text NOT NULL,"actorId" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,result jsonb NOT NULL,UNIQUE("practiceId","actorId","operationKey"));
CREATE FUNCTION rx_access(p text, clinical boolean DEFAULT true, writing boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=p AND m."userId"=current_setting('app.rx_actor_id',true) AND m.active AND u.active AND CASE WHEN writing THEN 'OPTOMETRIST'=ANY(m.roles) WHEN clinical THEN m.roles && ARRAY['OPTOMETRIST','TECHNICIAN']::"Role"[] ELSE m.roles && ARRAY['ADMIN','FRONT_DESK','OPTOMETRIST','TECHNICIAN']::"Role"[] END)
$$;
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['PrescriptionCorrection','PrescriptionDisposition','PrescriptionCorrectionOperation'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY rx_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND rx_access("practiceId",%L))',t,t<>'PrescriptionDisposition');
 EXECUTE format('CREATE POLICY rx_insert ON %I FOR INSERT WITH CHECK("practiceId"=current_setting(''app.tenant_id'',true) AND rx_access("practiceId",true,true))',t);
 EXECUTE format('CREATE TRIGGER immutable_rx BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;END $$;
CREATE FUNCTION rx_correction_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE old "Prescription"; child "Prescription";c "PrescriptionCorrection";BEGIN
 IF TG_TABLE_NAME='PrescriptionDisposition' THEN
 SELECT * INTO c FROM "PrescriptionCorrection" WHERE id=NEW.id AND "practiceId"=NEW."practiceId";
 IF c.id IS NULL OR c."prescriptionId"<>NEW."prescriptionId" OR c.kind<>NEW.kind OR c."replacementId" IS DISTINCT FROM NEW."replacementId" THEN RAISE EXCEPTION 'Disposition must match the correction';END IF;RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':rx-patient:'||NEW."patientId"));
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':rx:'||NEW."prescriptionId"));
 IF NOT rx_access(NEW."practiceId",true,true) OR NEW."actorId"<>current_setting('app.rx_actor_id',true) THEN RAISE EXCEPTION 'Active clinician authority is required';END IF;
 SELECT * INTO old FROM "Prescription" WHERE "practiceId"=NEW."practiceId" AND id=NEW."prescriptionId";
 IF old.id IS NULL OR old."patientId"<>NEW."patientId" OR EXISTS(SELECT 1 FROM "PrescriptionDisposition" WHERE "practiceId"=NEW."practiceId" AND "prescriptionId"=old.id) THEN RAISE EXCEPTION 'Prescription already corrected or patient mismatch';END IF;
 IF NEW.kind='REPLACE' THEN
 SELECT * INTO child FROM "Prescription" WHERE "practiceId"=NEW."practiceId" AND id=NEW."replacementId";
 IF child.id IS NULL OR child.id=old.id OR child."patientId"<>old."patientId" OR child.kind<>old.kind OR child."providerId"<>NEW."actorId" OR EXISTS(SELECT 1 FROM "PrescriptionRelease" WHERE "prescriptionId"=child.id) OR EXISTS(SELECT 1 FROM "PrescriptionCorrection" WHERE "practiceId"=NEW."practiceId" AND ("prescriptionId"=child.id OR "replacementId"=child.id)) THEN RAISE EXCEPTION 'Replacement must be an unreleased, unlinked prescription for the same patient and type';END IF;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER rx_correction_guard BEFORE INSERT ON "PrescriptionCorrection" FOR EACH ROW EXECUTE FUNCTION rx_correction_guard();
CREATE TRIGGER rx_disposition_guard BEFORE INSERT ON "PrescriptionDisposition" FOR EACH ROW EXECUTE FUNCTION rx_correction_guard();
CREATE FUNCTION rx_projection_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "PrescriptionDisposition" WHERE id=NEW.id AND "practiceId"=NEW."practiceId") THEN RAISE EXCEPTION 'Correction requires an atomic disposition';END IF;RETURN NEW;END $$;
CREATE CONSTRAINT TRIGGER rx_projection_required AFTER INSERT ON "PrescriptionCorrection" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rx_projection_required();
CREATE FUNCTION rx_release_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE expiry date;today date;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':rx:'||NEW."prescriptionId"));
 IF NOT rx_access(NEW."practiceId",false) OR NEW."witnessId"<>current_setting('app.rx_actor_id',true) THEN RAISE EXCEPTION 'Active staff authority is required';END IF;
 SELECT p."expiresAt",(clock_timestamp() AT TIME ZONE c.timezone)::date INTO expiry,today FROM "Prescription" p JOIN "Practice" c ON c.id=p."practiceId" WHERE p.id=NEW."prescriptionId" AND p."practiceId"=NEW."practiceId";
 IF expiry IS NULL OR expiry<today OR EXISTS(SELECT 1 FROM "PrescriptionDisposition" WHERE "practiceId"=NEW."practiceId" AND "prescriptionId"=NEW."prescriptionId") THEN RAISE EXCEPTION 'Only current prescriptions may be released';END IF;RETURN NEW;END $$;
CREATE TRIGGER rx_release_guard BEFORE INSERT ON "PrescriptionRelease" FOR EACH ROW EXECUTE FUNCTION rx_release_guard();
