ALTER TABLE "Patient" ADD COLUMN "billingVersion" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "BillingService" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"code" TEXT NOT NULL,"name" TEXT NOT NULL,"procedureCode" TEXT NOT NULL DEFAULT '',"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","code")
);
CREATE TABLE "BillingFeeSchedule" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"name" TEXT NOT NULL,"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","name")
);
CREATE TABLE "BillingFeeRate" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"serviceId" TEXT NOT NULL,"scheduleId" TEXT NOT NULL,"effectiveFrom" TEXT NOT NULL,"amountMinor" INTEGER NOT NULL CHECK("amountMinor">=0 AND "amountMinor"<=1000000000),"revision" INTEGER NOT NULL,
 "supersedesId" TEXT UNIQUE,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","scheduleId","serviceId","effectiveFrom","revision"),FOREIGN KEY("practiceId","serviceId") REFERENCES "BillingService"("practiceId","id"),FOREIGN KEY("practiceId","scheduleId") REFERENCES "BillingFeeSchedule"("practiceId","id")
);
CREATE TABLE "BillingCatalogRevision" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"entityId" TEXT NOT NULL,"before" JSONB NOT NULL,"after" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "BillingInvoice" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"encounterId" TEXT,"createKey" TEXT NOT NULL,"status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK("status" IN ('DRAFT','REVIEWED','ISSUED','VOID')),"version" INTEGER NOT NULL DEFAULT 1,
 "data" JSONB NOT NULL,"totalMinor" INTEGER NOT NULL DEFAULT 0 CHECK("totalMinor">=0 AND "totalMinor"<=1000000000),"number" TEXT,"reviewedSnapshot" JSONB,"issuedSnapshot" JSONB,"pdfBytes" BYTEA,"issuedAt" TIMESTAMP(3),"voidedAt" TIMESTAMP(3),"voidReason" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","createKey"),UNIQUE("practiceId","number"),
 FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId","id","patientId")
);
CREATE INDEX "BillingInvoice_practiceId_encounterId_idx" ON "BillingInvoice"("practiceId","encounterId");
CREATE INDEX "BillingInvoice_practiceId_patientId_createdAt_idx" ON "BillingInvoice"("practiceId","patientId","createdAt");
CREATE UNIQUE INDEX one_current_visit_invoice ON "BillingInvoice"("practiceId","encounterId") WHERE "encounterId" IS NOT NULL AND "status"<>'VOID';
CREATE TABLE "BillingInvoiceEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"invoiceId" TEXT NOT NULL,"kind" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId")
);
CREATE TABLE "BillingOperation" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"kind" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"result" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE TABLE "BillingEntry" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"operationId" TEXT NOT NULL,"invoiceId" TEXT,"lineId" TEXT,
 "kind" TEXT NOT NULL CHECK("kind" IN ('CHARGE','PAYMENT','ADJUSTMENT','REVERSAL','VOID')),"responsibility" TEXT CHECK("responsibility" IN ('PATIENT','INSURANCE_PENDING')),"amountMinor" INTEGER NOT NULL CHECK("amountMinor"<>0 AND abs("amountMinor"::bigint)<=1000000000),"description" TEXT NOT NULL,
 "method" TEXT,"reference" TEXT,"receiptNumber" TEXT,"receiptSnapshot" JSONB,"pdfBytes" BYTEA,"reversesId" TEXT UNIQUE,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","receiptNumber"),
 FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),FOREIGN KEY("practiceId","operationId","patientId") REFERENCES "BillingOperation"("practiceId","id","patientId"),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId"),FOREIGN KEY("practiceId","reversesId","patientId") REFERENCES "BillingEntry"("practiceId","id","patientId"),
 CHECK(("kind"='CHARGE' AND "amountMinor">0 AND "invoiceId" IS NOT NULL AND "responsibility" IS NOT NULL) OR ("kind"='PAYMENT' AND "amountMinor"<0 AND "invoiceId" IS NULL AND "responsibility" IS NULL) OR ("kind" IN ('ADJUSTMENT','VOID') AND "amountMinor"<0 AND "invoiceId" IS NOT NULL AND "responsibility" IS NOT NULL) OR ("kind"='REVERSAL' AND "reversesId" IS NOT NULL))
);
CREATE INDEX "BillingEntry_practiceId_patientId_createdAt_idx" ON "BillingEntry"("practiceId","patientId","createdAt");
CREATE TABLE "BillingAllocation" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"operationId" TEXT NOT NULL,"invoiceId" TEXT NOT NULL,"sourceEntryId" TEXT NOT NULL,"amountMinor" INTEGER NOT NULL CHECK("amountMinor"<>0 AND abs("amountMinor"::bigint)<=1000000000),"reversesId" TEXT UNIQUE,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","operationId","patientId") REFERENCES "BillingOperation"("practiceId","id","patientId"),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId"),FOREIGN KEY("practiceId","sourceEntryId","patientId") REFERENCES "BillingEntry"("practiceId","id","patientId"),FOREIGN KEY("practiceId","reversesId","patientId") REFERENCES "BillingAllocation"("practiceId","id","patientId"),CHECK(("reversesId" IS NULL AND "amountMinor">0) OR ("reversesId" IS NOT NULL AND "amountMinor"<0))
);
CREATE INDEX "BillingAllocation_practiceId_patientId_idx" ON "BillingAllocation"("practiceId","patientId");
CREATE TABLE "BillingCounter" ("practiceId" TEXT PRIMARY KEY,"invoice" INTEGER NOT NULL DEFAULT 0,"receipt" INTEGER NOT NULL DEFAULT 0);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['BillingService','BillingFeeSchedule','BillingFeeRate','BillingCatalogRevision','BillingInvoice','BillingInvoiceEvent','BillingOperation','BillingEntry','BillingAllocation','BillingCounter'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['BillingService','BillingFeeSchedule','BillingInvoice','BillingCounter'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['BillingFeeRate','BillingCatalogRevision','BillingInvoiceEvent','BillingOperation','BillingEntry','BillingAllocation'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 END LOOP;
END $$;
CREATE FUNCTION protect_billing_invoice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR OLD."status"='VOID' THEN RAISE EXCEPTION 'Invoice history cannot be removed or rewritten'; END IF;
 IF NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."encounterId" IS DISTINCT FROM OLD."encounterId" OR NEW."createKey"<>OLD."createKey" THEN RAISE EXCEPTION 'Invoice identity is immutable'; END IF;
 IF OLD."status"='ISSUED' AND (NEW."status"<>'VOID' OR (to_jsonb(NEW)-ARRAY['status','version','voidedAt','voidReason','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','voidedAt','voidReason','updatedAt'])) THEN RAISE EXCEPTION 'Issued invoice content and PDF are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_issued_invoice BEFORE UPDATE OR DELETE ON "BillingInvoice" FOR EACH ROW EXECUTE FUNCTION protect_billing_invoice();
