CREATE OR REPLACE FUNCTION accounting_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a "AccountingAccount"; m "AccountingMapping"; o "AccountingJournalLine"; BEGIN
 SELECT * INTO a FROM "AccountingAccount" WHERE id=NEW."accountId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO m FROM "AccountingMapping" WHERE id=NEW."mappingId" AND "practiceId"=NEW."practiceId";
 IF m.version IS DISTINCT FROM NEW."mappingVersion" THEN RAISE EXCEPTION 'Mapping version must match preserved revision'; END IF;
 IF NEW."originalLineId" IS NOT NULL THEN
 SELECT * INTO o FROM "AccountingJournalLine" WHERE id=NEW."originalLineId" AND "practiceId"=NEW."practiceId";
 IF NEW."sourceKind"<>o."sourceKind" OR
 (NEW."sourceKind"='BILLING_ENTRY' AND NOT EXISTS(SELECT 1 FROM "BillingEntry" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 (NEW."sourceKind"='BILLING_ALLOCATION' AND NOT EXISTS(SELECT 1 FROM "BillingAllocation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 NEW."sourceKind" NOT IN ('BILLING_ENTRY','BILLING_ALLOCATION') THEN RAISE EXCEPTION 'Correction line must reference its actual original source'; END IF;
 IF o."originalLineId" IS NOT NULL OR NEW."accountId"<>o."accountId" OR NEW."debitMinor"<>o."creditMinor" OR NEW."creditMinor"<>o."debitMinor" OR NEW."accountSnapshot"<>o."accountSnapshot" OR NEW."mappingId"<>o."mappingId" THEN RAISE EXCEPTION 'Source corrections must exactly reverse original posted lines'; END IF;
 ELSE
 IF NOT a.active OR NEW."accountId" NOT IN (m."debitAccountId",m."creditAccountId") OR NEW."accountSnapshot"<>jsonb_build_object('id',a.id,'code',a.code,'name',a.name,'kind',a.kind,'version',a.version) THEN RAISE EXCEPTION 'Posting requires an active mapped account and its exact snapshot'; END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION accounting_source_complete() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE expected integer; actual integer; BEGIN
 IF NEW."sourceKind"='BILLING_OPERATION' THEN
  SELECT count(*) INTO expected FROM (SELECT id FROM "BillingEntry" WHERE "practiceId"=NEW."practiceId" AND "operationId"=NEW."sourceId" UNION ALL SELECT id FROM "BillingAllocation" WHERE "practiceId"=NEW."practiceId" AND "operationId"=NEW."sourceId") s;
  SELECT count(*) INTO actual FROM "AccountingJournalSource" WHERE "practiceId"=NEW."practiceId" AND "journalId"=NEW.id AND "sourceKind" IN ('BILLING_ENTRY','BILLING_ALLOCATION');
 ELSE
  SELECT count(*) INTO expected FROM "InventoryReceiptLine" WHERE "practiceId"=NEW."practiceId" AND "receiptId"=NEW."sourceId";
  SELECT count(*) INTO actual FROM "AccountingJournalSource" WHERE "practiceId"=NEW."practiceId" AND "journalId"=NEW.id AND "sourceKind"='INVENTORY_RECEIPT_LINE';
 END IF;
 IF expected<>actual THEN RAISE EXCEPTION 'Journal must preserve every component of its source transaction'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER accounting_source_complete AFTER INSERT ON "AccountingJournal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_source_complete();
