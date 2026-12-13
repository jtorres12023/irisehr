CREATE OR REPLACE FUNCTION accounting_line_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a "AccountingAccount"; m "AccountingMapping"; o "AccountingJournalLine"; BEGIN
 SELECT * INTO a FROM "AccountingAccount" WHERE id=NEW."accountId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO m FROM "AccountingMapping" WHERE id=NEW."mappingId" AND "practiceId"=NEW."practiceId";
 IF m.version IS DISTINCT FROM NEW."mappingVersion" THEN RAISE EXCEPTION 'Mapping version must match preserved revision'; END IF;
 IF NEW."originalLineId" IS NOT NULL THEN
 SELECT * INTO o FROM "AccountingJournalLine" WHERE id=NEW."originalLineId" AND "practiceId"=NEW."practiceId";
 IF NEW."sourceKind"<>o."sourceKind" OR
 (NEW."sourceKind"='BILLING_ENTRY' AND NOT EXISTS(SELECT 1 FROM "BillingEntry" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 (NEW."sourceKind"='BILLING_ALLOCATION' AND NOT EXISTS(SELECT 1 FROM "BillingAllocation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sourceId" AND "reversesId"=o."sourceId")) OR
 (NEW."sourceKind"='OPTICAL_MOVEMENT' AND NOT EXISTS(SELECT 1 FROM "InventoryMovement" movement JOIN "InventoryOperation" op ON op."practiceId"=movement."practiceId" AND op.id=movement."operationId" JOIN "InventoryMovement" prior_move ON prior_move."practiceId"=movement."practiceId" AND prior_move."operationId"=op."reversalOfId" AND prior_move."stockId"=movement."stockId" WHERE movement."practiceId"=NEW."practiceId" AND movement.id=NEW."sourceId" AND prior_move.id=o."sourceId" AND movement.quantity=-prior_move.quantity)) OR
 NEW."sourceKind" NOT IN ('BILLING_ENTRY','BILLING_ALLOCATION','OPTICAL_MOVEMENT') THEN RAISE EXCEPTION 'Correction line must reference its actual original source'; END IF;
 IF o."originalLineId" IS NOT NULL OR NEW."accountId"<>o."accountId" OR NEW."debitMinor"<>o."creditMinor" OR NEW."creditMinor"<>o."debitMinor" OR NEW."accountSnapshot"<>o."accountSnapshot" OR NEW."mappingId"<>o."mappingId" THEN RAISE EXCEPTION 'Source corrections must exactly reverse original posted lines'; END IF;
 ELSE
 IF NOT a.active OR NEW."accountId" NOT IN (m."debitAccountId",m."creditAccountId") OR NEW."accountSnapshot"<>jsonb_build_object('id',a.id,'code',a.code,'name',a.name,'kind',a.kind,'version',a.version) THEN RAISE EXCEPTION 'Posting requires an active mapped account and its exact snapshot'; END IF;
 END IF;
 RETURN NEW;
END $$;

