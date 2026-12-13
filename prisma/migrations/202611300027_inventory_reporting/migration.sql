CREATE TABLE "InventoryPolicy" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"stockId" text NOT NULL,enabled boolean NOT NULL,minimum integer NOT NULL CHECK(minimum BETWEEN 0 AND 1000000000),target integer NOT NULL CHECK(target BETWEEN minimum AND 1000000000),version integer NOT NULL DEFAULT 1,"actorName" text NOT NULL,"updatedAt" timestamp(3) NOT NULL,
 UNIQUE("practiceId",id),UNIQUE("practiceId","stockId"),FOREIGN KEY("practiceId","stockId") REFERENCES "InventoryStock"("practiceId",id)
);
CREATE TABLE "InventoryLot" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"itemId" text NOT NULL,code text NOT NULL CHECK(length(code) BETWEEN 1 AND 80),"expiresOn" date,reason text NOT NULL,"actorId" text NOT NULL,"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),UNIQUE("practiceId","itemId",code),UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","itemId") REFERENCES "InventoryItem"("practiceId",id)
);
CREATE TABLE "InventoryLotMovement" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"itemId" text NOT NULL,"stockId" text NOT NULL,"lotId" text NOT NULL,"movementId" text,quantity integer NOT NULL CHECK(quantity BETWEEN -1000000000 AND 1000000000),reason text NOT NULL,"actorId" text NOT NULL,"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),UNIQUE("practiceId","operationKey"),UNIQUE("practiceId","movementId"),FOREIGN KEY("practiceId","itemId") REFERENCES "InventoryItem"("practiceId",id),FOREIGN KEY("practiceId","stockId") REFERENCES "InventoryStock"("practiceId",id),FOREIGN KEY("practiceId","lotId") REFERENCES "InventoryLot"("practiceId",id),FOREIGN KEY("practiceId","movementId") REFERENCES "InventoryMovement"("practiceId",id)
);
CREATE INDEX "InventoryLotMovement_practiceId_stockId_lotId_idx" ON "InventoryLotMovement"("practiceId","stockId","lotId");
CREATE TABLE "InventoryCountPreview" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"operationKey" text NOT NULL,fingerprint text NOT NULL,"sourceFingerprint" text NOT NULL,date text NOT NULL,rows jsonb NOT NULL,"actorId" text NOT NULL,"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE("practiceId",id),UNIQUE("practiceId","operationKey")
);
CREATE TABLE "InventoryCountCommit" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"previewId" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,reason text NOT NULL,"actorId" text NOT NULL,"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE("practiceId","previewId"),UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","previewId") REFERENCES "InventoryCountPreview"("practiceId",id)
);
CREATE FUNCTION validate_inventory_lot_movement() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "InventoryStock";l "InventoryLot";m "InventoryMovement"; BEGIN
 SELECT * INTO s FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."stockId" FOR UPDATE;
 SELECT * INTO l FROM "InventoryLot" WHERE "practiceId"=NEW."practiceId" AND id=NEW."lotId";
 IF s.id IS NULL OR l.id IS NULL OR s."itemId"<>NEW."itemId" OR l."itemId"<>NEW."itemId" OR NOT EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=s.id AND kind='OPENING') THEN RAISE EXCEPTION 'Lot allocation requires matching item, stock and known opening';END IF;
 IF NEW."movementId" IS NOT NULL THEN
 SELECT * INTO m FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND id=NEW."movementId";
 IF m.id IS NULL OR m."stockId"<>NEW."stockId" OR m."itemId"<>NEW."itemId" OR m.quantity<>NEW.quantity THEN RAISE EXCEPTION 'Lot movement must match its physical movement';END IF;
 END IF; RETURN NEW;END $$;
CREATE TRIGGER validate_inventory_lot_movement BEFORE INSERT ON "InventoryLotMovement" FOR EACH ROW EXECUTE FUNCTION validate_inventory_lot_movement();
CREATE FUNCTION reconcile_inventory_lots() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE book bigint;assigned bigint;BEGIN
 PERFORM 1 FROM "InventoryStock" WHERE "practiceId"=NEW."practiceId" AND id=NEW."stockId" FOR UPDATE;
 SELECT COALESCE(sum(quantity),0) INTO book FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId";
 SELECT COALESCE(sum(quantity),0) INTO assigned FROM "InventoryLotMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId";
 IF assigned>book OR EXISTS(SELECT FROM "InventoryLotMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId" GROUP BY "lotId" HAVING sum(quantity)<0) THEN RAISE EXCEPTION 'Lot quantities cannot exceed physical stock or become negative';END IF;
 RETURN NEW;END $$;
CREATE CONSTRAINT TRIGGER reconcile_inventory_lots AFTER INSERT ON "InventoryLotMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_inventory_lots();
CREATE CONSTRAINT TRIGGER reconcile_inventory_movement_lots AFTER INSERT ON "InventoryMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_inventory_lots();
DO $$ DECLARE t text;BEGIN
 FOREACH t IN ARRAY ARRAY['InventoryPolicy','InventoryLot','InventoryLotMovement','InventoryCountPreview','InventoryCountCommit'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF t<>'InventoryPolicy' THEN EXECUTE format('CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "InventoryPolicy" TO iris_app;END IF;
 END $$;
