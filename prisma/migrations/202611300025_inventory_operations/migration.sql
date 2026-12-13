ALTER TABLE "InventoryMovement" ADD CONSTRAINT "InventoryMovement_practiceId_id_key" UNIQUE("practiceId",id), ADD COLUMN "operationId" TEXT;
CREATE TABLE "InventoryOperation"(
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"itemId" TEXT NOT NULL,"stockId" TEXT NOT NULL,"destinationId" TEXT,"kind" TEXT NOT NULL CHECK(kind IN ('COUNT','ADJUST','DAMAGE','TRANSFER','RETURN','REVERSAL')),"quantity" INTEGER NOT NULL CHECK(quantity BETWEEN -1000000000 AND 1000000000),"observed" INTEGER CHECK(observed BETWEEN 0 AND 1000000000),"supplierId" TEXT,"receiptLineId" TEXT,"relatedMovementId" TEXT,"reversalOfId" TEXT,"reference" TEXT,"snapshot" JSONB NOT NULL,"effectiveOn" DATE NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),UNIQUE("practiceId","operationKey"),UNIQUE("practiceId","reversalOfId"),UNIQUE("practiceId","stockId",reference),UNIQUE("practiceId","supplierId",reference),
 FOREIGN KEY("practiceId","itemId") REFERENCES "InventoryItem"("practiceId",id),FOREIGN KEY("practiceId","stockId") REFERENCES "InventoryStock"("practiceId",id),FOREIGN KEY("practiceId","destinationId") REFERENCES "InventoryStock"("practiceId",id),FOREIGN KEY("practiceId","supplierId") REFERENCES "InventorySupplier"("practiceId",id),FOREIGN KEY("practiceId","receiptLineId") REFERENCES "InventoryReceiptLine"("practiceId",id),FOREIGN KEY("practiceId","relatedMovementId") REFERENCES "InventoryMovement"("practiceId",id),FOREIGN KEY("practiceId","reversalOfId") REFERENCES "InventoryOperation"("practiceId",id),
 CHECK((kind='COUNT')=(observed IS NOT NULL)),CHECK((kind='TRANSFER')=("destinationId" IS NOT NULL) OR kind='REVERSAL'),CHECK(kind<>'TRANSFER' OR quantity>0),CHECK(kind<>'DAMAGE' OR quantity<0),CHECK((kind='RETURN')=("supplierId" IS NOT NULL AND "receiptLineId" IS NOT NULL)),CHECK(kind<>'RETURN' OR (quantity<0 AND reference IS NOT NULL)),CHECK((kind='REVERSAL')=("reversalOfId" IS NOT NULL))
);
CREATE INDEX "InventoryOperation_practiceId_itemId_createdAt_idx" ON "InventoryOperation"("practiceId","itemId","createdAt");
ALTER TABLE "InventoryMovement" ADD CONSTRAINT movement_operation_fk FOREIGN KEY("practiceId","operationId") REFERENCES "InventoryOperation"("practiceId",id),DROP CONSTRAINT inventory_movement_kind,DROP CONSTRAINT "InventoryMovement_quantity_check";
ALTER TABLE "InventoryMovement" ADD CONSTRAINT inventory_movement_kind CHECK(
 (kind='OPENING' AND "receiptLineId" IS NULL AND "operationId" IS NULL AND quantity>=0) OR
 (kind='RECEIPT' AND "receiptLineId" IS NOT NULL AND "operationId" IS NULL AND quantity>0) OR
 (kind IN ('COUNT','ADJUST','DAMAGE','TRANSFER_OUT','TRANSFER_IN','RETURN','REVERSAL') AND "operationId" IS NOT NULL AND "receiptLineId" IS NULL)
),ADD CONSTRAINT inventory_quantity_range CHECK(quantity BETWEEN -1000000000 AND 1000000000);
CREATE UNIQUE INDEX "InventoryMovement_practiceId_operationId_stockId_key" ON "InventoryMovement"("practiceId","operationId","stockId");
ALTER FUNCTION validate_inventory_movement() RENAME TO validate_inventory_movement_base;
DROP TRIGGER validate_inventory_movement ON "InventoryMovement";
CREATE TRIGGER validate_inventory_movement_base BEFORE INSERT ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION validate_inventory_movement_base();
CREATE FUNCTION validate_inventory_operation() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "InventoryStock";d "InventoryStock";o "InventoryOperation";l "InventoryOrderLine";r "InventoryReceiptLine";h "InventoryReceipt";returned bigint;BEGIN
 SELECT * INTO s FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."stockId";
 IF NOT FOUND OR s."itemId"<>NEW."itemId" OR NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=s.id AND kind='OPENING') THEN RAISE EXCEPTION 'Operation requires matching stock and a recorded opening'; END IF;
 IF NEW."destinationId" IS NOT NULL THEN SELECT * INTO d FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."destinationId";IF d.id IS NULL OR d."itemId"<>NEW."itemId" OR d.id=s.id OR NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=d.id AND kind='OPENING') THEN RAISE EXCEPTION 'Destination must track the same item with its own opening';END IF;END IF;
 IF NEW."relatedMovementId" IS NOT NULL AND NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND id=NEW."relatedMovementId" AND "itemId"=NEW."itemId" AND "stockId"=NEW."stockId") THEN RAISE EXCEPTION 'Correction source is outside this stock record';END IF;
 IF NEW.kind='RETURN' THEN
 SELECT * INTO r FROM "InventoryReceiptLine" WHERE "practiceId"=NEW."practiceId" AND id=NEW."receiptLineId" FOR UPDATE;
 SELECT * INTO l FROM "InventoryOrderLine" WHERE "practiceId"=NEW."practiceId" AND id=r."orderLineId";SELECT * INTO h FROM "InventoryReceipt" WHERE "practiceId"=NEW."practiceId" AND id=r."receiptId";
 IF r.id IS NULL OR l."itemId"<>NEW."itemId" OR h."supplierId"<>NEW."supplierId" THEN RAISE EXCEPTION 'Return source item/supplier does not match the received delivery';END IF;
 SELECT COALESCE(-sum(a.quantity),0) INTO returned FROM "InventoryOperation" a WHERE a."practiceId"=NEW."practiceId" AND a.kind='RETURN' AND a."receiptLineId"=r.id AND NOT EXISTS(SELECT FROM "InventoryOperation" b WHERE b."practiceId"=a."practiceId" AND b."reversalOfId"=a.id);
 IF returned-NEW.quantity>r.quantity THEN RAISE EXCEPTION 'Return exceeds the unreturned delivery quantity';END IF;
 END IF;
 IF NEW.kind='REVERSAL' THEN SELECT * INTO o FROM "InventoryOperation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."reversalOfId";IF o.id IS NULL OR o.kind='REVERSAL' OR o."itemId"<>NEW."itemId" OR o."stockId"<>NEW."stockId" OR o."destinationId" IS DISTINCT FROM NEW."destinationId" OR NEW.quantity<>-o.quantity THEN RAISE EXCEPTION 'Reversal must preserve the original operation and compensate its quantity';END IF;END IF;
 RETURN NEW;END $$;
CREATE TRIGGER validate_inventory_operation BEFORE INSERT ON "InventoryOperation" FOR EACH ROW EXECUTE FUNCTION validate_inventory_operation();
CREATE FUNCTION validate_stock_operation_movement() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "InventoryOperation";expected integer;balance bigint;BEGIN
 IF NEW."operationId" IS NULL THEN RETURN NEW;END IF;
 SELECT * INTO o FROM "InventoryOperation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."operationId";
 IF o.id IS NULL OR o."itemId"<>NEW."itemId" OR o."effectiveOn"<>NEW."effectiveOn" THEN RAISE EXCEPTION 'Operation movement source does not match';END IF;
 PERFORM 1 FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."stockId" FOR UPDATE;
 SELECT COALESCE(sum(quantity),0) INTO balance FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId";
 IF balance+NEW.quantity<0 THEN RAISE EXCEPTION 'Stock movements cannot make stock negative';END IF;
 IF o.kind='TRANSFER' THEN IF NEW."stockId"=o."stockId" THEN expected:=-o.quantity;IF NEW.kind<>'TRANSFER_OUT' THEN RAISE EXCEPTION 'Transfer source kind is invalid';END IF;ELSIF NEW."stockId"=o."destinationId" THEN expected:=o.quantity;IF NEW.kind<>'TRANSFER_IN' THEN RAISE EXCEPTION 'Transfer destination kind is invalid';END IF;ELSE RAISE EXCEPTION 'Transfer stock is outside the operation';END IF;
 ELSIF o.kind='REVERSAL' THEN SELECT -quantity INTO expected FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "operationId"=o."reversalOfId" AND "stockId"=NEW."stockId";IF expected IS NULL OR NEW.kind<>'REVERSAL' THEN RAISE EXCEPTION 'Reversal must compensate an original movement';END IF;
 ELSE IF NEW."stockId"<>o."stockId" OR NEW.kind<>o.kind THEN RAISE EXCEPTION 'Operation stock or kind mismatch';END IF;expected:=o.quantity;
 IF o.kind='COUNT' AND (NEW.quantity<>o.observed-balance OR (o.snapshot->>'bookQuantity') IS NULL OR (o.snapshot->>'bookQuantity')::bigint<>balance) THEN RAISE EXCEPTION 'Count book/observed evidence is stale';END IF;
 END IF;
 IF NEW.quantity<>expected THEN RAISE EXCEPTION 'Operation movement quantity mismatch';END IF;RETURN NEW;END $$;
CREATE TRIGGER validate_stock_operation_movement BEFORE INSERT ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION validate_stock_operation_movement();
CREATE FUNCTION require_operation_movements() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE n integer;q bigint;BEGIN
 SELECT count(*),COALESCE(sum(quantity),0) INTO n,q FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "operationId"=NEW.id;
 IF NEW.kind='TRANSFER' OR (NEW.kind='REVERSAL' AND NEW."destinationId" IS NOT NULL) THEN IF n<>2 OR q<>0 THEN RAISE EXCEPTION 'Transfers and their reversals require balanced paired movements';END IF;
 ELSIF n<>1 OR q<>NEW.quantity THEN RAISE EXCEPTION 'Operation requires exactly one matching stock movement';END IF;RETURN NEW;END $$;
CREATE CONSTRAINT TRIGGER operation_movements AFTER INSERT ON "InventoryOperation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION require_operation_movements();
CREATE TRIGGER immutable_inventory_operation BEFORE UPDATE OR DELETE ON "InventoryOperation" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
ALTER TABLE "InventoryOperation" ENABLE ROW LEVEL SECURITY;ALTER TABLE "InventoryOperation" FORCE ROW LEVEL SECURITY;
CREATE POLICY practice_isolation ON "InventoryOperation" USING("practiceId"=current_setting('app.tenant_id',true)) WITH CHECK("practiceId"=current_setting('app.tenant_id',true));
CREATE POLICY portal_block ON "InventoryOperation" AS RESTRICTIVE USING(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL) WITH CHECK(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL);
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "InventoryOperation" TO iris_app;END IF;END $$;
