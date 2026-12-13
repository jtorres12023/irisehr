CREATE TABLE "AccountingAccount" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),name text NOT NULL CHECK(length(name) BETWEEN 2 AND 120),kind text NOT NULL CHECK(kind IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1 CHECK(version>0),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" timestamp(3) NOT NULL,
 UNIQUE("practiceId",id),UNIQUE("practiceId",code)
);
CREATE TABLE "AccountingMapping" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"sourceClass" text NOT NULL CHECK("sourceClass" IN ('CHARGE_PATIENT','CHARGE_INSURANCE','ADJUSTMENT_PATIENT','ADJUSTMENT_INSURANCE','TRANSFER_PATIENT','TRANSFER_INSURANCE','RECEIPT_CASH','RECEIPT_CHECK','RECEIPT_EXTERNAL_CARD','RECEIPT_BANK_TRANSFER','RECEIPT_OTHER','RECEIPT_PORTAL_SANDBOX','INSURANCE_PAYMENT','ALLOCATION','INVENTORY_RECEIPT')),version integer NOT NULL CHECK(version>0),"debitAccountId" text NOT NULL,"creditAccountId" text NOT NULL,"accountSnapshot" jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("debitAccountId"<>"creditAccountId"),UNIQUE("practiceId",id),UNIQUE("practiceId","sourceClass",version),FOREIGN KEY("practiceId","debitAccountId") REFERENCES "AccountingAccount"("practiceId",id),FOREIGN KEY("practiceId","creditAccountId") REFERENCES "AccountingAccount"("practiceId",id)
);
CREATE TABLE "AccountingOperation" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"operationKey" text NOT NULL,fingerprint text NOT NULL,kind text NOT NULL,snapshot jsonb NOT NULL,result jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),UNIQUE("practiceId","operationKey")
);
CREATE TABLE "AccountingJournal" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"sourceKind" text NOT NULL CHECK("sourceKind" IN ('BILLING_OPERATION','INVENTORY_RECEIPT')),"sourceId" text NOT NULL,"sourceFingerprint" text NOT NULL,"previewFingerprint" text NOT NULL,"sourceDate" text NOT NULL CHECK("sourceDate" ~ '^\d{4}-\d{2}-\d{2}$'),timezone text NOT NULL,"adapterVersion" integer NOT NULL CHECK("adapterVersion">0),currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),mode text NOT NULL DEFAULT 'SYNTHETIC_LOCAL' CHECK(mode='SYNTHETIC_LOCAL'),"debitMinor" bigint NOT NULL,"creditMinor" bigint NOT NULL,"lineCount" integer NOT NULL CHECK("lineCount" BETWEEN 2 AND 400),"sourceCount" integer NOT NULL CHECK("sourceCount" BETWEEN 2 AND 201),reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("debitMinor">0 AND "debitMinor"="creditMinor" AND "debitMinor"<=9000000000000),UNIQUE("practiceId",id),UNIQUE("practiceId","sourceKind","sourceId")
);
CREATE INDEX "AccountingJournal_practiceId_createdAt_idx" ON "AccountingJournal"("practiceId","createdAt");
CREATE TABLE "AccountingJournalSource" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"journalId" text NOT NULL,"sourceKind" text NOT NULL CHECK("sourceKind" IN ('BILLING_OPERATION','BILLING_ENTRY','BILLING_ALLOCATION','INVENTORY_RECEIPT','INVENTORY_RECEIPT_LINE')),"sourceId" text NOT NULL,fingerprint text NOT NULL,snapshot jsonb NOT NULL,href text NOT NULL,"recordedAt" timestamp(3) NOT NULL,
 UNIQUE("practiceId",id),UNIQUE("practiceId","sourceKind","sourceId"),UNIQUE("practiceId","journalId","sourceKind","sourceId"),FOREIGN KEY("practiceId","journalId") REFERENCES "AccountingJournal"("practiceId",id)
);
CREATE TABLE "AccountingJournalLine" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"journalId" text NOT NULL,ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 400),"accountId" text NOT NULL,"accountSnapshot" jsonb NOT NULL,"mappingId" text,"mappingVersion" integer,"sourceKind" text NOT NULL,"sourceId" text NOT NULL,"originalLineId" text UNIQUE,"debitMinor" bigint NOT NULL,"creditMinor" bigint NOT NULL,
 CHECK(("debitMinor">0 AND "creditMinor"=0) OR ("creditMinor">0 AND "debitMinor"=0)),CHECK("debitMinor"<=9000000000000 AND "creditMinor"<=9000000000000),CHECK("mappingId" IS NOT NULL AND "mappingVersion">0),UNIQUE("practiceId",id),UNIQUE("practiceId","journalId",ordinal),
 FOREIGN KEY("practiceId","journalId") REFERENCES "AccountingJournal"("practiceId",id),FOREIGN KEY("practiceId","accountId") REFERENCES "AccountingAccount"("practiceId",id),FOREIGN KEY("practiceId","mappingId") REFERENCES "AccountingMapping"("practiceId",id),FOREIGN KEY("practiceId","originalLineId") REFERENCES "AccountingJournalLine"("practiceId",id),FOREIGN KEY("practiceId","journalId","sourceKind","sourceId") REFERENCES "AccountingJournalSource"("practiceId","journalId","sourceKind","sourceId")
);
CREATE INDEX "AccountingJournalLine_practiceId_sourceKind_sourceId_idx" ON "AccountingJournalLine"("practiceId","sourceKind","sourceId");
CREATE FUNCTION accounting_account_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Accounting accounts must be deactivated, not deleted'; END IF;
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW.code<>OLD.code OR NEW.kind<>OLD.kind OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Accounting account identity is immutable; use the next version'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_account_version BEFORE UPDATE OR DELETE ON "AccountingAccount" FOR EACH ROW EXECUTE FUNCTION accounting_account_version();
CREATE FUNCTION accounting_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "AccountingJournal"; n integer; d numeric; c numeric; sn integer; BEGIN
 IF TG_TABLE_NAME='AccountingJournal' THEN SELECT * INTO j FROM "AccountingJournal" WHERE id=NEW.id AND "practiceId"=NEW."practiceId";
 ELSE SELECT * INTO j FROM "AccountingJournal" WHERE id=NEW."journalId" AND "practiceId"=NEW."practiceId"; END IF;
 SELECT count(*),coalesce(sum("debitMinor"),0),coalesce(sum("creditMinor"),0) INTO n,d,c FROM "AccountingJournalLine" WHERE "practiceId"=j."practiceId" AND "journalId"=j.id;
 SELECT count(*) INTO sn FROM "AccountingJournalSource" WHERE "practiceId"=j."practiceId" AND "journalId"=j.id;
 IF n<>j."lineCount" OR sn<>j."sourceCount" OR d<>c OR d<>j."debitMinor" OR c<>j."creditMinor" OR NOT EXISTS(SELECT 1 FROM "AccountingJournalSource" WHERE "practiceId"=j."practiceId" AND "journalId"=j.id AND "sourceKind"=j."sourceKind" AND "sourceId"=j."sourceId") THEN RAISE EXCEPTION 'Posted journal must have complete source evidence and balanced exact-cent lines'; END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION accounting_source_exists() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "AccountingJournal"; valid boolean:=false; BEGIN
 SELECT * INTO j FROM "AccountingJournal" WHERE id=NEW."journalId" AND "practiceId"=NEW."practiceId";
 CASE NEW."sourceKind"
 WHEN 'BILLING_OPERATION' THEN SELECT EXISTS(SELECT 1 FROM "BillingOperation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND id=j."sourceId") INTO valid;
 WHEN 'BILLING_ENTRY' THEN SELECT EXISTS(SELECT 1 FROM "BillingEntry" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND "operationId"=j."sourceId") INTO valid;
 WHEN 'BILLING_ALLOCATION' THEN SELECT EXISTS(SELECT 1 FROM "BillingAllocation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND "operationId"=j."sourceId") INTO valid;
 WHEN 'INVENTORY_RECEIPT' THEN SELECT EXISTS(SELECT 1 FROM "InventoryReceipt" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='INVENTORY_RECEIPT' AND id=j."sourceId") INTO valid;
 WHEN 'INVENTORY_RECEIPT_LINE' THEN SELECT EXISTS(SELECT 1 FROM "InventoryReceiptLine" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='INVENTORY_RECEIPT' AND "receiptId"=j."sourceId") INTO valid;
 END CASE;
 IF NOT valid THEN RAISE EXCEPTION 'Journal source must belong to its practice and source transaction'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_source_exists BEFORE INSERT ON "AccountingJournalSource" FOR EACH ROW EXECUTE FUNCTION accounting_source_exists();
CREATE FUNCTION accounting_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a "AccountingAccount"; m "AccountingMapping"; o "AccountingJournalLine"; BEGIN
 SELECT * INTO a FROM "AccountingAccount" WHERE id=NEW."accountId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO m FROM "AccountingMapping" WHERE id=NEW."mappingId" AND "practiceId"=NEW."practiceId";
 IF m.version IS DISTINCT FROM NEW."mappingVersion" THEN RAISE EXCEPTION 'Mapping version must match preserved revision'; END IF;
 IF NEW."originalLineId" IS NOT NULL THEN
 SELECT * INTO o FROM "AccountingJournalLine" WHERE id=NEW."originalLineId" AND "practiceId"=NEW."practiceId";
 IF o."originalLineId" IS NOT NULL OR NEW."accountId"<>o."accountId" OR NEW."debitMinor"<>o."creditMinor" OR NEW."creditMinor"<>o."debitMinor" OR NEW."accountSnapshot"<>o."accountSnapshot" OR NEW."mappingId"<>o."mappingId" THEN RAISE EXCEPTION 'Source corrections must exactly reverse original posted lines'; END IF;
 ELSE
 IF NOT a.active OR NEW."accountId" NOT IN (m."debitAccountId",m."creditAccountId") OR NEW."accountSnapshot"<>jsonb_build_object('id',a.id,'code',a.code,'name',a.name,'kind',a.kind,'version',a.version) THEN RAISE EXCEPTION 'Posting requires an active mapped account and its exact snapshot'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_line_snapshot BEFORE INSERT ON "AccountingJournalLine" FOR EACH ROW EXECUTE FUNCTION accounting_line_snapshot();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['AccountingMapping','AccountingOperation','AccountingJournal','AccountingJournalSource','AccountingJournalLine'] LOOP
 EXECUTE format('CREATE TRIGGER immutable_accounting BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['AccountingJournal','AccountingJournalLine','AccountingJournalSource'] LOOP
 EXECUTE format('CREATE CONSTRAINT TRIGGER balanced_accounting AFTER INSERT ON %I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_journal_balanced()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['AccountingAccount','AccountingMapping','AccountingOperation','AccountingJournal','AccountingJournalSource','AccountingJournalLine'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY accounting_admin ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[]))) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[])))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "AccountingAccount" TO iris_app; END IF;
END $$;
