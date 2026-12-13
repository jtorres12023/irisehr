CREATE TABLE "ContactLensFinalization"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"episodeId" text NOT NULL,"episodeVersion" integer NOT NULL CHECK("episodeVersion">0),"prescriptionId" text NOT NULL,"basisFingerprint" text NOT NULL CHECK("basisFingerprint" ~ '^[a-f0-9]{64}$'),"sourceSnapshot" jsonb NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId","episodeId"),UNIQUE("practiceId","prescriptionId"),UNIQUE("practiceId","actorId","operationKey"),FOREIGN KEY("practiceId","episodeId") REFERENCES "ContactLensEvent"("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),FOREIGN KEY("practiceId","prescriptionId") REFERENCES "Prescription"("practiceId",id));
CREATE INDEX "ContactLensFinalization_practiceId_patientId_idx" ON "ContactLensFinalization"("practiceId","patientId");
CREATE TABLE "PrescriptionReleaseOperation"(id text PRIMARY KEY,"practiceId" text NOT NULL,"actorId" text NOT NULL REFERENCES "User"(id),"operationKey" text NOT NULL,"prescriptionId" text NOT NULL,fingerprint text NOT NULL,UNIQUE("practiceId","actorId","operationKey"),FOREIGN KEY("practiceId","prescriptionId") REFERENCES "Prescription"("practiceId",id));
ALTER TABLE "ContactLensFinalization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactLensFinalization" FORCE ROW LEVEL SECURITY;
CREATE POLICY finalization_read ON "ContactLensFinalization" FOR SELECT USING("practiceId"=current_setting('app.tenant_id',true) AND rx_access("practiceId"));
CREATE POLICY finalization_write ON "ContactLensFinalization" FOR INSERT WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND rx_access("practiceId",true,true) AND "actorId"=current_setting('app.rx_actor_id',true));
ALTER TABLE "PrescriptionReleaseOperation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PrescriptionReleaseOperation" FORCE ROW LEVEL SECURITY;
CREATE POLICY release_operation ON "PrescriptionReleaseOperation" FOR ALL USING("practiceId"=current_setting('app.tenant_id',true) AND rx_access("practiceId",false) AND "actorId"=current_setting('app.rx_actor_id',true)) WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND rx_access("practiceId",false) AND "actorId"=current_setting('app.rx_actor_id',true));
CREATE TRIGGER immutable_finalization BEFORE UPDATE OR DELETE ON "ContactLensFinalization" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_release_operation BEFORE UPDATE OR DELETE ON "PrescriptionReleaseOperation" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "ContactLensFinalization","PrescriptionReleaseOperation" TO iris_app;END IF;END $$;
CREATE FUNCTION fitting_finalization_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE root "ContactLensEvent";trial "ContactLensEvent";followup "ContactLensEvent";rx "Prescription";v integer;state text;eye text;s jsonb;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':fitting:'||NEW."episodeId"));
 IF NOT rx_access(NEW."practiceId",true,true) OR NEW."actorId"<>current_setting('app.rx_actor_id',true) THEN RAISE EXCEPTION 'Active clinician authority required';END IF;
 SELECT * INTO root FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."episodeId" AND kind='OPEN';
 SELECT max(version) INTO v FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId";
 SELECT payload->>'state' INTO state FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='STATUS' ORDER BY version DESC LIMIT 1;
 IF root.id IS NULL OR root."patientId"<>NEW."patientId" OR v<>NEW."episodeVersion" OR COALESCE(state,'OPEN') NOT IN ('OPEN','CLOSED') THEN RAISE EXCEPTION 'Review the current eligible fitting episode';END IF;
 SELECT * INTO rx FROM "Prescription" WHERE "practiceId"=NEW."practiceId" AND id=NEW."prescriptionId";
 IF rx.id IS NULL OR rx."patientId"<>NEW."patientId" OR rx.kind<>'CONTACT_LENS' OR rx."providerId"<>NEW."actorId" OR rx."issuedSnapshot"->'fittingSource' IS DISTINCT FROM NEW."sourceSnapshot" OR NEW."sourceSnapshot"->>'episodeId' IS DISTINCT FROM NEW."episodeId" OR (NEW."sourceSnapshot"->>'episodeVersion')::integer IS DISTINCT FROM v OR NEW."sourceSnapshot"->>'basisFingerprint' IS DISTINCT FROM NEW."basisFingerprint" OR NEW."sourceSnapshot"->>'reviewerId' IS DISTINCT FROM NEW."actorId" OR EXISTS(SELECT 1 FROM "PrescriptionRelease" WHERE "practiceId"=NEW."practiceId" AND "prescriptionId"=rx.id) THEN RAISE EXCEPTION 'Finalization must match a new unreleased contact lens prescription and its immutable source';END IF;
 FOREACH eye IN ARRAY ARRAY['OD','OS'] LOOP
 s:=NEW."sourceSnapshot"->'eyes'->eye;
 SELECT * INTO trial FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='TRIAL' AND payload->>'trialId'=s->'trial'->>'id' ORDER BY version DESC LIMIT 1;
 IF trial.id IS NULL OR (s->'trial'->>'version')::integer IS DISTINCT FROM (trial.payload->>'trialVersion')::integer OR s->'trial'->'fields' IS DISTINCT FROM trial.payload->'fields' OR trial.payload->'fields'->>'eye'<>eye OR trial.payload->'fields'->>'state'<>'ACTIVE' THEN RAISE EXCEPTION 'Finalization requires each current active eye-specific trial';END IF;
 IF COALESCE(s->>'followUpId','')='' THEN
 IF length(btrim(COALESCE(s->>'noFollowUpReason',''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Record why no follow-up is used';END IF;
 ELSE
 SELECT * INTO followup FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND id=s->>'followUpId' AND kind='FOLLOW_UP';
 IF followup.id IS NULL OR followup.payload->>'trialId'<>trial.payload->>'trialId' OR followup.payload->>'trialVersion'<>trial.payload->>'trialVersion' OR s->'followUp'->'payload' IS DISTINCT FROM followup.payload OR EXISTS(SELECT 1 FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='VOID_RECORD' AND payload->>'eventId'=followup.id) THEN RAISE EXCEPTION 'Review a current unvoided follow-up for the selected trial';END IF;
 END IF;
 END LOOP;RETURN NEW;
END $$;
CREATE TRIGGER fitting_finalization_guard BEFORE INSERT ON "ContactLensFinalization" FOR EACH ROW EXECUTE FUNCTION fitting_finalization_guard();
