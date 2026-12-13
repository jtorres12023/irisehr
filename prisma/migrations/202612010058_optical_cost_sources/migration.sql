ALTER TABLE "AccountingMapping" DROP CONSTRAINT "AccountingMapping_sourceClass_check";
ALTER TABLE "AccountingMapping" ADD CHECK("sourceClass" IN ('CHARGE_PATIENT','CHARGE_INSURANCE','ADJUSTMENT_PATIENT','ADJUSTMENT_INSURANCE','TRANSFER_PATIENT','TRANSFER_INSURANCE','RECEIPT_CASH','RECEIPT_CHECK','RECEIPT_EXTERNAL_CARD','RECEIPT_BANK_TRANSFER','RECEIPT_OTHER','RECEIPT_PORTAL_SANDBOX','INSURANCE_PAYMENT','ALLOCATION','INVENTORY_RECEIPT','OPTICAL_COGS'));
ALTER TABLE "AccountingJournal" DROP CONSTRAINT "AccountingJournal_sourceKind_check";
ALTER TABLE "AccountingJournal" ADD CHECK("sourceKind" IN ('BILLING_OPERATION','INVENTORY_RECEIPT','OPTICAL_EVENT'));
ALTER TABLE "AccountingJournalSource" DROP CONSTRAINT "AccountingJournalSource_sourceKind_check";
ALTER TABLE "AccountingJournalSource" ADD CHECK("sourceKind" IN ('BILLING_OPERATION','BILLING_ENTRY','BILLING_ALLOCATION','INVENTORY_RECEIPT','INVENTORY_RECEIPT_LINE','OPTICAL_EVENT','OPTICAL_MOVEMENT'));
CREATE OR REPLACE FUNCTION accounting_source_exists() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE j "AccountingJournal"; valid boolean:=false; BEGIN
 SELECT * INTO j FROM "AccountingJournal" WHERE id=NEW."journalId" AND "practiceId"=NEW."practiceId";
 CASE NEW."sourceKind"
 WHEN 'BILLING_OPERATION' THEN SELECT EXISTS(SELECT 1 FROM "BillingOperation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND id=j."sourceId") INTO valid;
 WHEN 'BILLING_ENTRY' THEN SELECT EXISTS(SELECT 1 FROM "BillingEntry" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND "operationId"=j."sourceId") INTO valid;
 WHEN 'BILLING_ALLOCATION' THEN SELECT EXISTS(SELECT 1 FROM "BillingAllocation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='BILLING_OPERATION' AND "operationId"=j."sourceId") INTO valid;
 WHEN 'INVENTORY_RECEIPT' THEN SELECT EXISTS(SELECT 1 FROM "InventoryReceipt" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='INVENTORY_RECEIPT' AND id=j."sourceId") INTO valid;
 WHEN 'INVENTORY_RECEIPT_LINE' THEN SELECT EXISTS(SELECT 1 FROM "InventoryReceiptLine" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId" AND j."sourceKind"='INVENTORY_RECEIPT' AND "receiptId"=j."sourceId") INTO valid;
 WHEN 'OPTICAL_EVENT' THEN SELECT EXISTS(SELECT 1 FROM "OpticalEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND j."sourceKind"='OPTICAL_EVENT' AND id=j."sourceId" AND kind IN ('DELIVERED','RETURN')) INTO valid;
 WHEN 'OPTICAL_MOVEMENT' THEN SELECT EXISTS(SELECT 1 FROM "OpticalEvent" e JOIN "InventoryMovement" m ON m."practiceId"=e."practiceId" AND (e.snapshot->'effects'->'stockOperationIds') ? m."operationId" WHERE e."practiceId"=NEW."practiceId" AND e.id=j."sourceId" AND j."sourceKind"='OPTICAL_EVENT' AND m.id=NEW."sourceId") INTO valid;
 END CASE;
 IF NOT valid THEN RAISE EXCEPTION 'Journal source must belong to its practice and source transaction'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION accounting_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a "AccountingAccount"; m "AccountingMapping"; o "AccountingJournalLine"; BEGIN
 SELECT * INTO a FROM "AccountingAccount" WHERE id=NEW."accountId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO m FROM "AccountingMapping" WHERE id=NEW."mappingId" AND "practiceId"=NEW."practiceId";
 IF m.version IS DISTINCT FROM NEW."mappingVersion" THEN RAISE EXCEPTION 'Mapping version must match preserved revision'; END IF;
 IF NEW."originalLineId" IS NOT NULL THEN
 SELECT * INTO o FROM "AccountingJournalLine" WHERE id=NEW."originalLineId" AND "practiceId"=NEW."practiceId";
 IF NEW."sourceKind"<>o."sourceKind" OR
 (NEW."sourceKind"='BILLING_ENTRY' AND NOT EXISTS(SELECT 1 FROM "BillingEntry" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 (NEW."sourceKind"='BILLING_ALLOCATION' AND NOT EXISTS(SELECT 1 FROM "BillingAllocation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 (NEW."sourceKind"='OPTICAL_MOVEMENT' AND NOT EXISTS(SELECT 1 FROM "InventoryMovement" m JOIN "InventoryOperation" op ON op."practiceId"=m."practiceId" AND op.id=m."operationId" JOIN "InventoryMovement" old ON old."practiceId"=m."practiceId" AND old."operationId"=op."reversalOfId" AND old."stockId"=m."stockId" WHERE m."practiceId"=NEW."practiceId" AND m.id=NEW."sourceId" AND old.id=o."sourceId" AND m.quantity=-old.quantity)) OR
 NEW."sourceKind" NOT IN ('BILLING_ENTRY','BILLING_ALLOCATION','OPTICAL_MOVEMENT') THEN RAISE EXCEPTION 'Correction line must reference its actual original source'; END IF;
 IF o."originalLineId" IS NOT NULL OR NEW."accountId"<>o."accountId" OR NEW."debitMinor"<>o."creditMinor" OR NEW."creditMinor"<>o."debitMinor" OR NEW."accountSnapshot"<>o."accountSnapshot" OR NEW."mappingId"<>o."mappingId" THEN RAISE EXCEPTION 'Source corrections must exactly reverse original posted lines'; END IF;
 ELSE
 IF NOT a.active OR NEW."accountId" NOT IN (m."debitAccountId",m."creditAccountId") OR NEW."accountSnapshot"<>jsonb_build_object('id',a.id,'code',a.code,'name',a.name,'kind',a.kind,'version',a.version) THEN RAISE EXCEPTION 'Posting requires an active mapped account and its exact snapshot'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION accounting_source_complete() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE expected integer; actual integer; BEGIN
 IF NEW."sourceKind"='BILLING_OPERATION' THEN
  SELECT count(*) INTO expected FROM (SELECT id FROM "BillingEntry" WHERE "practiceId"=NEW."practiceId" AND "operationId"=NEW."sourceId" UNION ALL SELECT id FROM "BillingAllocation" WHERE "practiceId"=NEW."practiceId" AND "operationId"=NEW."sourceId") s;
  SELECT count(*) INTO actual FROM "AccountingJournalSource" WHERE "practiceId"=NEW."practiceId" AND "journalId"=NEW.id AND "sourceKind" IN ('BILLING_ENTRY','BILLING_ALLOCATION');
 ELSIF NEW."sourceKind"='OPTICAL_EVENT' THEN
 SELECT jsonb_array_length(snapshot->'effects'->'stockOperationIds') INTO expected FROM "OpticalEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId";
 SELECT count(*) INTO actual FROM "AccountingJournalSource" WHERE "practiceId"=NEW."practiceId" AND "journalId"=NEW.id AND "sourceKind"='OPTICAL_MOVEMENT';
 ELSE
  SELECT count(*) INTO expected FROM "InventoryReceiptLine" WHERE "practiceId"=NEW."practiceId" AND "receiptId"=NEW."sourceId";
  SELECT count(*) INTO actual FROM "AccountingJournalSource" WHERE "practiceId"=NEW."practiceId" AND "journalId"=NEW.id AND "sourceKind"='INVENTORY_RECEIPT_LINE';
 END IF;
 IF expected<>actual THEN RAISE EXCEPTION 'Journal must preserve every component of its source transaction'; END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION accounting_period_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE recorded timestamp; BEGIN
 IF NEW."sourceKind"='BILLING_OPERATION' THEN SELECT "createdAt" INTO recorded FROM "BillingOperation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId";
 ELSIF NEW."sourceKind"='OPTICAL_EVENT' THEN SELECT "createdAt" INTO recorded FROM "OpticalEvent" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId";
 ELSE SELECT "createdAt" INTO recorded FROM "InventoryReceipt" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId"; END IF;
 PERFORM assert_accounting_period_open(NEW."practiceId",NEW."sourceDate",recorded);RETURN NEW;
END $$;
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['OpticalOrder','OpticalEvent'] LOOP
 EXECUTE format('DROP POLICY optical_read ON %I',t);
 EXECUTE format('CREATE POLICY optical_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND (optical_access("practiceId") OR (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles)))))',t);
 END LOOP;END $$;
CREATE FUNCTION optical_period_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.kind IN ('DELIVERED','RETURN') THEN PERFORM assert_accounting_period_open(NEW."practiceId",NULL,NEW."createdAt");END IF;RETURN NEW;END $$;
CREATE TRIGGER optical_period_guard BEFORE INSERT ON "OpticalEvent" FOR EACH ROW EXECUTE FUNCTION optical_period_guard();
