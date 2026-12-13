CREATE TABLE "Remittance" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"invoiceId" TEXT NOT NULL,"claimId" TEXT NOT NULL,"submissionId" TEXT NOT NULL,
 "adapterId" TEXT NOT NULL,"environment" TEXT NOT NULL CHECK("environment"='SANDBOX'),"scenario" TEXT NOT NULL,"rawPayload" TEXT NOT NULL,"sha256" TEXT NOT NULL,"normalized" JSONB,"externalKey" TEXT,"semanticFingerprint" TEXT NOT NULL,"duplicateOfId" TEXT,"matched" BOOLEAN NOT NULL,"exceptionReason" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'RECEIVED' CHECK("status" IN ('RECEIVED','EXCEPTION','REVIEWED','POSTED','REVERSED','DISMISSED')),"version" INTEGER NOT NULL DEFAULT 1,"reviewedSnapshot" JSONB,"postedAt" TIMESTAMP(3),"reversedAt" TIMESTAMP(3),"dismissalReason" TEXT,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","externalKey"),
 FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId"),FOREIGN KEY("practiceId","submissionId","claimId","patientId") REFERENCES "ClaimSubmission"("practiceId","id","claimId","patientId")
);
CREATE INDEX "Remittance_practiceId_status_createdAt_idx" ON "Remittance"("practiceId","status","createdAt");
CREATE UNIQUE INDEX one_active_claim_remittance ON "Remittance"("practiceId","claimId") WHERE "status"='POSTED';
CREATE TABLE "RemittanceRequest" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"remittanceId" TEXT NOT NULL,"requestKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","requestKey"),FOREIGN KEY("practiceId","remittanceId","patientId") REFERENCES "Remittance"("practiceId","id","patientId")
);
CREATE TABLE "RemittanceEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"remittanceId" TEXT NOT NULL,"kind" TEXT NOT NULL,"data" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","remittanceId","patientId") REFERENCES "Remittance"("practiceId","id","patientId")
);
CREATE TABLE "RemittancePosting" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"invoiceId" TEXT NOT NULL,"remittanceId" TEXT NOT NULL,"operationId" TEXT NOT NULL,"direction" TEXT NOT NULL CHECK("direction" IN ('POST','REVERSE')),"data" JSONB NOT NULL,"reversesId" TEXT UNIQUE,
 "actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","remittanceId","patientId") REFERENCES "Remittance"("practiceId","id","patientId"),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId"),FOREIGN KEY("practiceId","operationId","patientId") REFERENCES "BillingOperation"("practiceId","id","patientId"),FOREIGN KEY("practiceId","reversesId","patientId") REFERENCES "RemittancePosting"("practiceId","id","patientId"),CHECK(("direction"='POST' AND "reversesId" IS NULL) OR ("direction"='REVERSE' AND "reversesId" IS NOT NULL))
);
ALTER TABLE "BillingEntry" ADD COLUMN "remittancePostingId" TEXT;
ALTER TABLE "BillingEntry" ADD FOREIGN KEY("practiceId","remittancePostingId","patientId") REFERENCES "RemittancePosting"("practiceId","id","patientId");
DO $$ DECLARE c record; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='"BillingEntry"'::regclass AND contype='c' AND pg_get_constraintdef(oid) ILIKE '%kind%' LOOP EXECUTE format('ALTER TABLE "BillingEntry" DROP CONSTRAINT %I',c.conname);END LOOP;
END $$;
ALTER TABLE "BillingEntry" ADD CONSTRAINT billing_entry_kind CHECK("kind" IN ('CHARGE','PAYMENT','ADJUSTMENT','REVERSAL','VOID','INSURANCE_PAYMENT','INSURANCE_ADJUSTMENT','RESPONSIBILITY_TRANSFER'));
ALTER TABLE "BillingEntry" ADD CONSTRAINT billing_entry_shape CHECK(
 ("kind"='CHARGE' AND "amountMinor">0 AND "invoiceId" IS NOT NULL AND "responsibility" IS NOT NULL) OR
 ("kind"='PAYMENT' AND "amountMinor"<0 AND "invoiceId" IS NULL AND "responsibility" IS NULL) OR
 ("kind" IN ('ADJUSTMENT','VOID') AND "amountMinor"<0 AND "invoiceId" IS NOT NULL AND "responsibility" IS NOT NULL) OR
 ("kind"='REVERSAL' AND "reversesId" IS NOT NULL) OR
 ("kind" IN ('INSURANCE_PAYMENT','INSURANCE_ADJUSTMENT') AND "amountMinor"<0 AND "invoiceId" IS NOT NULL AND "responsibility"='INSURANCE_PENDING' AND "remittancePostingId" IS NOT NULL) OR
 ("kind"='RESPONSIBILITY_TRANSFER' AND "invoiceId" IS NOT NULL AND "remittancePostingId" IS NOT NULL AND (("responsibility"='PATIENT' AND "amountMinor">0) OR ("responsibility"='INSURANCE_PENDING' AND "amountMinor"<0)))
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['Remittance','RemittanceRequest','RemittanceEvent','RemittancePosting'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "Remittance" TO iris_app; END IF;
 FOREACH t IN ARRAY ARRAY['RemittanceRequest','RemittanceEvent','RemittancePosting'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 END LOOP;
END $$;
CREATE FUNCTION protect_remittance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR OLD."status" IN ('REVERSED','DISMISSED') THEN RAISE EXCEPTION 'Remittance history is immutable'; END IF;
 IF (to_jsonb(NEW)-ARRAY['status','version','reviewedSnapshot','postedAt','reversedAt','dismissalReason','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','reviewedSnapshot','postedAt','reversedAt','dismissalReason','updatedAt']) THEN RAISE EXCEPTION 'Remittance source is immutable'; END IF;
 IF OLD."status"='POSTED' AND (NEW."status"<>'REVERSED' OR (to_jsonb(NEW)-ARRAY['status','version','reversedAt','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','reversedAt','updatedAt'])) THEN RAISE EXCEPTION 'Posted remittance can only be reversed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_remittance_source BEFORE UPDATE OR DELETE ON "Remittance" FOR EACH ROW EXECUTE FUNCTION protect_remittance();
