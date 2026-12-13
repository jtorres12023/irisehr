CREATE TABLE "Claim" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"invoiceId" TEXT NOT NULL,
 "version" INTEGER NOT NULL DEFAULT 1,"status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK("status" IN ('DRAFT','REVIEWED','QUEUED','REJECTED','ACCEPTED','UNKNOWN','CLOSED')),
 "data" JSONB NOT NULL,"reviewedSnapshot" JSONB,"sourceFingerprint" TEXT,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","invoiceId"),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId")
);
CREATE INDEX "Claim_practiceId_status_updatedAt_idx" ON "Claim"("practiceId","status","updatedAt");
CREATE TABLE "ClaimEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"claimId" TEXT NOT NULL,"kind" TEXT NOT NULL,"data" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","claimId","patientId") REFERENCES "Claim"("practiceId","id","patientId")
);
CREATE TABLE "ClaimSubmission" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"claimId" TEXT NOT NULL,"sequence" INTEGER NOT NULL,
 "idempotencyKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"adapterId" TEXT NOT NULL,"environment" TEXT NOT NULL CHECK("environment"='SANDBOX'),"scenario" TEXT NOT NULL,"previousSubmissionId" TEXT,"snapshot" JSONB NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'QUEUED' CHECK("status" IN ('QUEUED','RUNNING','DONE','UNKNOWN','CANCELLED','BLOCKED')),"leaseToken" TEXT,"startedAt" TIMESTAMP(3),"completedAt" TIMESTAMP(3),"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","claimId","patientId"),UNIQUE("practiceId","idempotencyKey"),UNIQUE("practiceId","claimId","sequence"),FOREIGN KEY("practiceId","claimId","patientId") REFERENCES "Claim"("practiceId","id","patientId")
);
CREATE INDEX "ClaimSubmission_practiceId_status_createdAt_idx" ON "ClaimSubmission"("practiceId","status","createdAt");
CREATE TABLE "ClaimResponse" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"claimId" TEXT NOT NULL,"submissionId" TEXT NOT NULL,"kind" TEXT NOT NULL,"outcome" TEXT NOT NULL,"rawPayload" TEXT NOT NULL,"sha256" TEXT NOT NULL,"normalized" JSONB,"message" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","submissionId","claimId","patientId") REFERENCES "ClaimSubmission"("practiceId","id","claimId","patientId")
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['Claim','ClaimEvent','ClaimSubmission','ClaimResponse'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['Claim','ClaimSubmission'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['ClaimEvent','ClaimResponse'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 END LOOP;
END $$;
CREATE FUNCTION protect_claim_submission() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR (to_jsonb(NEW)-ARRAY['status','leaseToken','startedAt','completedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','leaseToken','startedAt','completedAt']) THEN RAISE EXCEPTION 'Claim submission source is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_claim_submission BEFORE UPDATE OR DELETE ON "ClaimSubmission" FOR EACH ROW EXECUTE FUNCTION protect_claim_submission();
CREATE FUNCTION protect_claim_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."invoiceId"<>OLD."invoiceId" OR OLD."status"='CLOSED' THEN RAISE EXCEPTION 'Claim identity and closed history are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_claim_identity BEFORE UPDATE OR DELETE ON "Claim" FOR EACH ROW EXECUTE FUNCTION protect_claim_identity();
