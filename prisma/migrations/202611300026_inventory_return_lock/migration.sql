CREATE OR REPLACE FUNCTION validate_inventory_operation() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "InventoryStock";d "InventoryStock";o "InventoryOperation";l "InventoryOrderLine";r "InventoryReceiptLine";h "InventoryReceipt";returned bigint;BEGIN
 SELECT * INTO s FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."stockId";
 IF NOT FOUND OR s."itemId"<>NEW."itemId" OR NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=s.id AND kind='OPENING') THEN RAISE EXCEPTION 'Operation requires matching stock and a recorded opening'; END IF;
 IF NEW."destinationId" IS NOT NULL THEN SELECT * INTO d FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."destinationId";IF d.id IS NULL OR d."itemId"<>NEW."itemId" OR d.id=s.id OR NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=d.id AND kind='OPENING') THEN RAISE EXCEPTION 'Destination must track the same item with its own opening';END IF;END IF;
 IF NEW."relatedMovementId" IS NOT NULL AND NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND id=NEW."relatedMovementId" AND "itemId"=NEW."itemId" AND "stockId"=NEW."stockId") THEN RAISE EXCEPTION 'Correction source is outside this stock record';END IF;
 IF NEW.kind='RETURN' THEN
 -- Receipt evidence is immutable and intentionally has no UPDATE grant.
 -- Serialize return limits without requesting row-update privileges.
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW."practiceId" || ':inventory-return:' || NEW."receiptLineId",0));
 SELECT * INTO r FROM "InventoryReceiptLine" WHERE "practiceId"=NEW."practiceId" AND id=NEW."receiptLineId";
 SELECT * INTO l FROM "InventoryOrderLine" WHERE "practiceId"=NEW."practiceId" AND id=r."orderLineId";SELECT * INTO h FROM "InventoryReceipt" WHERE "practiceId"=NEW."practiceId" AND id=r."receiptId";
 IF r.id IS NULL OR l."itemId"<>NEW."itemId" OR h."supplierId"<>NEW."supplierId" THEN RAISE EXCEPTION 'Return source item/supplier does not match the received delivery';END IF;
 SELECT COALESCE(-sum(a.quantity),0) INTO returned FROM "InventoryOperation" a WHERE a."practiceId"=NEW."practiceId" AND a.kind='RETURN' AND a."receiptLineId"=r.id AND NOT EXISTS(SELECT FROM "InventoryOperation" b WHERE b."practiceId"=a."practiceId" AND b."reversalOfId"=a.id);
 IF returned-NEW.quantity>r.quantity THEN RAISE EXCEPTION 'Return exceeds the unreturned delivery quantity';END IF;
 END IF;
 IF NEW.kind='REVERSAL' THEN SELECT * INTO o FROM "InventoryOperation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."reversalOfId";IF o.id IS NULL OR o.kind='REVERSAL' OR o."itemId"<>NEW."itemId" OR o."stockId"<>NEW."stockId" OR o."destinationId" IS DISTINCT FROM NEW."destinationId" OR NEW.quantity<>-o.quantity THEN RAISE EXCEPTION 'Reversal must preserve the original operation and compensate its quantity';END IF;END IF;
 RETURN NEW;END $$;
