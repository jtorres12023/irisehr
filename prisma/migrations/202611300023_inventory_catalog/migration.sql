CREATE TABLE "InventoryItem" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"sku" TEXT NOT NULL,"name" TEXT NOT NULL,"category" TEXT NOT NULL CHECK("category" IN ('FRAMES','CONTACT_LENSES','SUPPLIES','OTHER')),"stockUnit" TEXT NOT NULL,"manufacturer" TEXT NOT NULL DEFAULT '',"model" TEXT NOT NULL DEFAULT '',"variant" TEXT NOT NULL DEFAULT '',"notes" TEXT NOT NULL DEFAULT '',"active" BOOLEAN NOT NULL DEFAULT true,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","sku"),CHECK("sku"=upper("sku") AND "sku" ~ '^[A-Z0-9][A-Z0-9._/-]{0,59}$'),CHECK(length(btrim("stockUnit")) BETWEEN 1 AND 40)
);
CREATE INDEX "InventoryItem_practiceId_name_idx" ON "InventoryItem"("practiceId","name");
CREATE TABLE "InventoryStock" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"itemId" TEXT NOT NULL,"locationId" TEXT NOT NULL,"version" INTEGER NOT NULL DEFAULT 1,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","id"),UNIQUE("practiceId","id","itemId","locationId"),UNIQUE("practiceId","itemId","locationId"),FOREIGN KEY("practiceId","itemId") REFERENCES "InventoryItem"("practiceId","id"),FOREIGN KEY("practiceId","locationId") REFERENCES "Location"("practiceId","id")
);
CREATE TABLE "InventoryMovement" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"itemId" TEXT NOT NULL,"locationId" TEXT NOT NULL,"stockId" TEXT NOT NULL,"kind" TEXT NOT NULL CHECK("kind"='OPENING'),"quantity" INTEGER NOT NULL CHECK("quantity" BETWEEN 0 AND 1000000000),"stockUnit" TEXT NOT NULL,"itemSnapshot" JSONB NOT NULL,"effectiveOn" DATE NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),UNIQUE("practiceId","stockId","kind"),FOREIGN KEY("practiceId","stockId","itemId","locationId") REFERENCES "InventoryStock"("practiceId","id","itemId","locationId")
);
CREATE INDEX "InventoryMovement_practiceId_itemId_createdAt_idx" ON "InventoryMovement"("practiceId","itemId","createdAt");
CREATE TABLE "InventoryEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"itemId" TEXT NOT NULL,"entityId" TEXT NOT NULL,"kind" TEXT NOT NULL,"snapshot" JSONB NOT NULL,"reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),FOREIGN KEY("practiceId","itemId") REFERENCES "InventoryItem"("practiceId","id")
);
CREATE INDEX "InventoryEvent_practiceId_itemId_createdAt_idx" ON "InventoryEvent"("practiceId","itemId","createdAt");
CREATE FUNCTION protect_inventory_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Inventory records retain history; changes require a new version'; END IF;
 IF TG_TABLE_NAME='InventoryStock' THEN IF NEW."itemId"<>OLD."itemId" OR NEW."locationId"<>OLD."locationId" THEN RAISE EXCEPTION 'Stock identity and location are immutable'; END IF; END IF;
 IF TG_TABLE_NAME='InventoryItem' THEN IF (NEW.sku<>OLD.sku OR NEW."stockUnit"<>OLD."stockUnit") AND EXISTS(SELECT FROM "InventoryMovement" WHERE "practiceId"=OLD."practiceId" AND "itemId"=OLD.id) THEN RAISE EXCEPTION 'SKU and stock unit are fixed once stock is recorded'; END IF; END IF;
 RETURN NEW;END $$;
CREATE FUNCTION validate_inventory_movement() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE i "InventoryItem";BEGIN
 SELECT * INTO i FROM "InventoryItem" WHERE "practiceId"=NEW."practiceId" AND id=NEW."itemId" FOR UPDATE;
 IF NOT FOUND OR NOT i.active OR i."stockUnit"<>NEW."stockUnit" OR NEW."itemSnapshot"->>'sku' IS DISTINCT FROM i.sku OR NEW."itemSnapshot"->>'stockUnit' IS DISTINCT FROM i."stockUnit" THEN RAISE EXCEPTION 'Inventory movement source does not match the active item'; END IF;
 RETURN NEW;END $$;
CREATE TRIGGER validate_inventory_movement BEFORE INSERT ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION validate_inventory_movement();
CREATE TRIGGER immutable_inventory_movement BEFORE UPDATE OR DELETE ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_inventory_event BEFORE UPDATE OR DELETE ON "InventoryEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['InventoryItem','InventoryStock','InventoryMovement','InventoryEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);IF t IN ('InventoryItem','InventoryStock') THEN EXECUTE format('GRANT UPDATE ON %I TO iris_app',t); END IF; END IF;
 IF t IN ('InventoryItem','InventoryStock') THEN EXECUTE format('CREATE TRIGGER protect_inventory BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION protect_inventory_record()',t); END IF;
 END LOOP;END $$;
