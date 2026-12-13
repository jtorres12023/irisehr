CREATE TABLE "VisitReadiness"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"encounterId" TEXT NOT NULL,
 "state" TEXT NOT NULL DEFAULT 'PREPARING' CHECK("state" IN ('PREPARING','READY','ACCEPTED')),
 "version" INTEGER NOT NULL DEFAULT 1,"items" JSONB NOT NULL,"sourceFingerprint" TEXT NOT NULL,
 "sentAt" TIMESTAMP(3),"sentBy" TEXT,"sentByName" TEXT,"acceptedAt" TIMESTAMP(3),"acceptedBy" TEXT,"acceptedByName" TEXT,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","encounterId"),UNIQUE("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId","id","patientId")
);
CREATE TABLE "ReadinessEvent"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"readinessId" TEXT NOT NULL,"encounterId" TEXT NOT NULL,
 "operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"kind" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"reason" TEXT NOT NULL,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),
 FOREIGN KEY("practiceId","readinessId","patientId") REFERENCES "VisitReadiness"("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId","id","patientId")
);
CREATE INDEX "ReadinessEvent_practiceId_encounterId_createdAt_idx" ON "ReadinessEvent"("practiceId","encounterId","createdAt");
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['VisitReadiness','ReadinessEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "VisitReadiness" TO iris_app; END IF;
END $$;
CREATE TRIGGER immutable_readiness_event BEFORE UPDATE OR DELETE ON "ReadinessEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION protect_readiness_source() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW."version"<>OLD."version"+1 OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."encounterId"<>OLD."encounterId" OR NEW."id"<>OLD."id" OR NEW."createdAt"<>OLD."createdAt" THEN RAISE EXCEPTION 'Readiness source is immutable; changes require a new version'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER protect_readiness_source BEFORE UPDATE OR DELETE ON "VisitReadiness" FOR EACH ROW EXECUTE FUNCTION protect_readiness_source();
