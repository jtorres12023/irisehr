CREATE OR REPLACE FUNCTION inventory_cost_basis_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE m "InventoryMovement"; latest integer; parent_at timestamp; BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':inventory'));
 SELECT * INTO m FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND id=NEW."movementId";
 IF m.id IS NULL OR m.quantity<=0 OR m.kind NOT IN ('OPENING','ADJUST','COUNT') THEN RAISE EXCEPTION 'Only positive opening/count/adjustment movements accept reviewed cost inputs';END IF;
 IF NOT EXISTS(SELECT 1 FROM "InventoryCostPolicy" WHERE "practiceId"=NEW."practiceId" AND method='FIFO_RECORDED_V1') THEN RAISE EXCEPTION 'Adopt a reviewed costing policy first';END IF;
 PERFORM assert_accounting_period_open(NEW."practiceId",NULL,m."createdAt");
 IF m."operationId" IS NOT NULL THEN SELECT "createdAt" INTO parent_at FROM "InventoryOperation" WHERE "practiceId"=NEW."practiceId" AND id=m."operationId"; PERFORM assert_accounting_period_open(NEW."practiceId",NULL,parent_at);END IF;
 SELECT COALESCE(MAX(version),0) INTO latest FROM "InventoryCostBasis" WHERE "practiceId"=NEW."practiceId" AND "movementId"=NEW."movementId";
 IF NEW.version<>latest+1 THEN RAISE EXCEPTION 'Cost basis requires the next version'; END IF;RETURN NEW;
END $$;
CREATE FUNCTION inventory_valuation_capture_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.snapshot->>'schemaVersion' IS DISTINCT FROM '1' OR NEW.snapshot->>'practiceId' IS DISTINCT FROM NEW."practiceId" OR NEW.snapshot->>'fingerprint' IS DISTINCT FROM NEW.fingerprint OR NEW.snapshot->>'method' IS DISTINCT FROM 'FIFO_RECORDED_V1' OR NEW.snapshot->>'mode' IS DISTINCT FROM 'SYNTHETIC_LOCAL' OR NEW.snapshot->'window'->>'from' IS DISTINCT FROM NEW."from" OR NEW.snapshot->'window'->>'through' IS DISTINCT FROM NEW.through OR NEW.snapshot->'policy'->>'id' IS NULL THEN RAISE EXCEPTION 'Valuation capture requires its reviewed policy, dates and frozen evidence'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER inventory_valuation_capture_guard BEFORE INSERT ON "InventoryValuationCapture" FOR EACH ROW EXECUTE FUNCTION inventory_valuation_capture_guard();
