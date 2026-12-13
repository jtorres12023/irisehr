CREATE FUNCTION optical_effect_evidence() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "OpticalOrder";p "Prescription";previous jsonb;effects jsonb;line jsonb;leg jsonb;original jsonb;operation "InventoryOperation";bill "BillingOperation";move "InventoryMovement";delivery "OpticalEvent";countExpected integer;countActual integer;today date;BEGIN
 SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 SELECT snapshot->'after' INTO previous FROM "OpticalEvent" WHERE "practiceId"=NEW."practiceId" AND "orderId"=NEW."orderId" AND version=NEW.version-1;
 IF NEW.snapshot->'before' IS DISTINCT FROM COALESCE(previous,'null'::jsonb) THEN RAISE EXCEPTION 'Optical event must preserve the exact preceding version';END IF;
 IF o.status IS DISTINCT FROM (CASE NEW.kind WHEN 'QUOTE' THEN 'QUOTE' WHEN 'ISSUE' THEN 'ORDERED' WHEN 'CANCEL' THEN 'CANCELLED' WHEN 'RETURN' THEN 'RETURNED' ELSE NEW.kind END) THEN RAISE EXCEPTION 'Optical event kind must match its resulting state';END IF;
 IF o."remakeOfId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "OpticalOrder" parent WHERE parent."practiceId"=o."practiceId" AND parent.id=o."remakeOfId" AND parent."patientId"=o."patientId" AND parent.status IN ('DELIVERED','RETURNED')) THEN RAISE EXCEPTION 'Remake must reference the same patient and a completed source';END IF;
 IF NEW.kind IN ('QUOTE','ISSUE','IN_LAB','READY','DELIVERED') THEN
 PERFORM set_config('app.rx_actor_id',NEW."actorId",true);
 SELECT * INTO p FROM "Prescription" WHERE "practiceId"=o."practiceId" AND id=o."prescriptionId";
 SELECT (clock_timestamp() AT TIME ZONE timezone)::date INTO today FROM "Practice" WHERE id=o."practiceId";
 IF p."expiresAt"<today OR EXISTS(SELECT 1 FROM "PrescriptionDisposition" WHERE "practiceId"=o."practiceId" AND "prescriptionId"=p.id) THEN RAISE EXCEPTION 'Optical production and delivery require a current prescription';END IF;
 END IF;
 effects:=NEW.snapshot->'effects';
 IF NEW.kind IN ('ISSUE','CANCEL','RETURN') AND o."invoiceId" IS NOT NULL THEN
 SELECT * INTO bill FROM "BillingOperation" WHERE "practiceId"=o."practiceId" AND id=effects->>'billingOperationId';
 IF bill.id IS NULL OR bill."patientId"<>o."patientId" OR bill.result->>'id' IS DISTINCT FROM o."invoiceId" OR bill.kind IS DISTINCT FROM (CASE WHEN NEW.kind='ISSUE' THEN 'ISSUE' ELSE 'VOID' END) THEN RAISE EXCEPTION 'Optical financial effect must reference its actual billing transaction';END IF;
 IF NEW.kind<>'ISSUE' AND NOT EXISTS(SELECT 1 FROM "Membership" WHERE "practiceId"=o."practiceId" AND "userId"=NEW."actorId" AND active AND 'ADMIN'=ANY(roles)) THEN RAISE EXCEPTION 'Administrator authority is required for optical financial correction';END IF;
 END IF;
 IF NEW.kind NOT IN ('DELIVERED','RETURN') THEN
 IF COALESCE(jsonb_array_length(effects->'stockOperationIds'),0)<>0 THEN RAISE EXCEPTION 'Only delivery and restocked return create physical optical stock effects';END IF;RETURN NULL;
 END IF;
 IF NEW.kind='RETURN' THEN SELECT * INTO delivery FROM "OpticalEvent" WHERE "practiceId"=o."practiceId" AND "orderId"=o.id AND kind='DELIVERED';END IF;
 countExpected:=0;
 FOR line IN SELECT * FROM jsonb_array_elements(o.data->'lines') LOOP
 IF COALESCE(line->>'stockId','')='' THEN CONTINUE;END IF;
 IF NEW.kind='RETURN' AND NOT (effects->'restockLineIds') ? (line->>'id') THEN CONTINUE;END IF;
 countExpected:=countExpected+1;
 SELECT x INTO leg FROM jsonb_array_elements(effects->'stockOperations') x WHERE x->>'lineId'=line->>'id';
 SELECT * INTO operation FROM "InventoryOperation" WHERE "practiceId"=o."practiceId" AND id=leg->>'operationId';
 SELECT * INTO move FROM "InventoryMovement" WHERE "practiceId"=o."practiceId" AND "operationId"=operation.id;
 IF operation.id IS NULL OR move.id IS NULL OR operation."stockId"<>line->>'stockId' OR operation.snapshot->>'opticalOrderId' IS DISTINCT FROM o.id OR operation.snapshot->>'opticalEventId' IS DISTINCT FROM NEW.id OR NOT (effects->'stockOperationIds') ? operation.id THEN RAISE EXCEPTION 'Optical stock effect must reference its exact order/event/source movement';END IF;
 IF NEW.kind='DELIVERED' THEN
 IF operation.kind<>'ADJUST' OR move.quantity<>-(line->>'quantity')::integer THEN RAISE EXCEPTION 'Delivery must consume exactly the reserved line quantity';END IF;
 ELSE
 SELECT x INTO original FROM jsonb_array_elements(delivery.snapshot->'effects'->'stockOperations') x WHERE x->>'lineId'=line->>'id';
 IF operation.kind<>'REVERSAL' OR operation."reversalOfId" IS DISTINCT FROM original->>'operationId' OR move.quantity<>(line->>'quantity')::integer THEN RAISE EXCEPTION 'Restock must reverse its exact original delivery';END IF;
 END IF;
 IF COALESCE(line->>'lotId','')<>'' THEN IF NOT EXISTS(SELECT 1 FROM "InventoryLotMovement" WHERE "practiceId"=o."practiceId" AND "movementId"=move.id AND "lotId"=line->>'lotId' AND quantity=move.quantity) THEN RAISE EXCEPTION 'Optical lot effects must retain their original lot';END IF;
 ELSE IF EXISTS(SELECT 1 FROM "InventoryLotMovement" WHERE "practiceId"=o."practiceId" AND "movementId"=move.id) THEN RAISE EXCEPTION 'Unassigned optical stock cannot silently change lot';END IF;END IF;
 END LOOP;
 IF countExpected<>COALESCE(jsonb_array_length(effects->'stockOperationIds'),0) OR countExpected<>COALESCE(jsonb_array_length(effects->'stockOperations'),0) THEN RAISE EXCEPTION 'Preserve every optical stock component without extras or omissions';END IF;
 RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER optical_effect_evidence AFTER INSERT ON "OpticalEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_effect_evidence();
