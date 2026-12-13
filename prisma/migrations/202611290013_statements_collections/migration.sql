ALTER TABLE "Patient" ADD COLUMN "collectionsVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BillingCounter" ADD COLUMN "statement" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "BillingStatement" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"number" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"sourceFingerprint" TEXT NOT NULL,"pdfBytes" BYTEA NOT NULL,"status" TEXT NOT NULL DEFAULT 'ISSUED' CHECK("status" IN ('ISSUED','VOID')),"version" INTEGER NOT NULL DEFAULT 1,"voidReason" TEXT,"voidedAt" TIMESTAMP(3),"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),UNIQUE("practiceId","number"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE INDEX "BillingStatement_practiceId_patientId_createdAt_idx" ON "BillingStatement"("practiceId","patientId","createdAt");
CREATE TABLE "BillingStatementEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"statementId" TEXT NOT NULL,"kind" TEXT NOT NULL,"data" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","statementId","patientId") REFERENCES "BillingStatement"("practiceId","id","patientId")
);
CREATE TABLE "CollectionTask" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"invoiceId" TEXT,"kind" TEXT NOT NULL CHECK("kind" IN ('PATIENT_FOLLOWUP','INSURANCE_FOLLOWUP','DISPUTE','PAYMENT_ARRANGEMENT')),"status" TEXT NOT NULL DEFAULT 'OPEN' CHECK("status" IN ('OPEN','IN_PROGRESS','RESOLVED','CANCELLED')),"title" TEXT NOT NULL,"note" TEXT NOT NULL,"dueOn" TEXT NOT NULL,"installmentMinor" INTEGER CHECK("installmentMinor">0 AND "installmentMinor"<=1000000000),"assigneeId" TEXT,"assigneeName" TEXT,"version" INTEGER NOT NULL DEFAULT 1,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId","id","patientId"),
 CHECK(("kind"='PAYMENT_ARRANGEMENT' AND "invoiceId" IS NOT NULL AND "installmentMinor" IS NOT NULL) OR ("kind"<>'PAYMENT_ARRANGEMENT' AND "installmentMinor" IS NULL)),CHECK("kind"<>'DISPUTE' OR "invoiceId" IS NOT NULL)
);
CREATE INDEX "CollectionTask_practiceId_patientId_status_dueOn_idx" ON "CollectionTask"("practiceId","patientId","status","dueOn");
CREATE UNIQUE INDEX one_active_collection_control ON "CollectionTask"("practiceId","invoiceId","kind") WHERE "kind" IN ('DISPUTE','PAYMENT_ARRANGEMENT') AND "status" IN ('OPEN','IN_PROGRESS');
CREATE TABLE "BillingContactPreference" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"data" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","patientId"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE TABLE "CollectionEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"taskId" TEXT,"kind" TEXT NOT NULL,"data" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),FOREIGN KEY("practiceId","taskId","patientId") REFERENCES "CollectionTask"("practiceId","id","patientId")
);
CREATE TABLE "CollectionsRequest" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"kind" TEXT NOT NULL,"result" JSONB NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id")
);
CREATE TABLE "StatementDelivery" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"statementId" TEXT NOT NULL,"channel" TEXT NOT NULL CHECK("channel" IN ('EMAIL','SMS')),"environment" TEXT NOT NULL DEFAULT 'SANDBOX' CHECK("environment"='SANDBOX'),"recipient" TEXT NOT NULL,"body" TEXT NOT NULL,"consentSnapshot" JSONB NOT NULL,"status" TEXT NOT NULL DEFAULT 'PREPARED' CHECK("status" IN ('PREPARED','SIMULATED','BLOCKED')),"reason" TEXT,"providerReference" TEXT,"completedAt" TIMESTAMP(3),"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","id","patientId"),FOREIGN KEY("practiceId","statementId","patientId") REFERENCES "BillingStatement"("practiceId","id","patientId")
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['BillingStatement','BillingStatementEvent','CollectionTask','BillingContactPreference','CollectionEvent','CollectionsRequest','StatementDelivery'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['BillingStatement','CollectionTask','BillingContactPreference','StatementDelivery'] LOOP
  IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['BillingStatementEvent','CollectionEvent','CollectionsRequest'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 END LOOP;
END $$;
CREATE FUNCTION protect_billing_statement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR OLD."status"='VOID' OR NEW."status"<>'VOID' OR (to_jsonb(NEW)-ARRAY['status','version','voidedAt','voidReason']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','version','voidedAt','voidReason']) THEN RAISE EXCEPTION 'Statement source and PDF are immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER immutable_statement BEFORE UPDATE OR DELETE ON "BillingStatement" FOR EACH ROW EXECUTE FUNCTION protect_billing_statement();
CREATE FUNCTION protect_statement_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR OLD."status"<>'PREPARED' OR NEW."status" NOT IN ('SIMULATED','BLOCKED') OR (to_jsonb(NEW)-ARRAY['status','reason','providerReference','completedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','reason','providerReference','completedAt']) THEN RAISE EXCEPTION 'Statement notification source is immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER immutable_statement_delivery BEFORE UPDATE OR DELETE ON "StatementDelivery" FOR EACH ROW EXECUTE FUNCTION protect_statement_delivery();
CREATE FUNCTION protect_collection_task_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId" OR NEW."kind"<>OLD."kind" THEN RAISE EXCEPTION 'Collection task identity is immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER immutable_collection_task_identity BEFORE UPDATE OR DELETE ON "CollectionTask" FOR EACH ROW EXECUTE FUNCTION protect_collection_task_identity();
CREATE FUNCTION protect_billing_contact_identity() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" THEN RAISE EXCEPTION 'Billing contact identity is immutable'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER immutable_billing_contact_identity BEFORE UPDATE OR DELETE ON "BillingContactPreference" FOR EACH ROW EXECUTE FUNCTION protect_billing_contact_identity();
