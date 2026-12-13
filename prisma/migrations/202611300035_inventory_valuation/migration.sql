CREATE TABLE "InventoryCostPolicy" (id text PRIMARY KEY,"practiceId" text NOT NULL UNIQUE REFERENCES "Practice"(id),method text NOT NULL CHECK(method='FIFO_RECORDED_V1'),version integer NOT NULL DEFAULT 1 CHECK(version=1),reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE("practiceId",id));
CREATE TABLE "InventoryCostBasis" (id text PRIMARY KEY,"practiceId" text NOT NULL,"movementId" text NOT NULL,version integer NOT NULL CHECK(version>0),"unitCostMinor" integer NOT NULL CHECK("unitCostMinor">=0),reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE("practiceId",id),UNIQUE("practiceId","movementId",version),FOREIGN KEY("practiceId","movementId") REFERENCES "InventoryMovement"("practiceId",id));
CREATE TABLE "InventoryValuationCapture" (id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"from" text NOT NULL,through text NOT NULL CHECK(through>="from"),fingerprint text NOT NULL,snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE("practiceId",id));
CREATE INDEX "InventoryValuationCapture_practiceId_createdAt_idx" ON "InventoryValuationCapture"("practiceId","createdAt");
CREATE FUNCTION inventory_cost_basis_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE m "InventoryMovement"; latest integer; BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':inventory'));
 SELECT * INTO m FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND id=NEW."movementId";
 IF m.id IS NULL OR m.quantity<=0 OR m.kind NOT IN ('OPENING','ADJUST','COUNT') THEN RAISE EXCEPTION 'Only positive opening/count/adjustment movements accept reviewed cost inputs';END IF;
 PERFORM assert_accounting_period_open(NEW."practiceId",NULL,m."createdAt");
 SELECT COALESCE(MAX(version),0) INTO latest FROM "InventoryCostBasis" WHERE "practiceId"=NEW."practiceId" AND "movementId"=NEW."movementId";
 IF NEW.version<>latest+1 THEN RAISE EXCEPTION 'Cost basis requires the next version'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER inventory_cost_basis_guard BEFORE INSERT ON "InventoryCostBasis" FOR EACH ROW EXECUTE FUNCTION inventory_cost_basis_guard();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['InventoryCostPolicy','InventoryCostBasis','InventoryValuationCapture'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY accounting_admin ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[]))) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[])))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 EXECUTE format('CREATE TRIGGER immutable_inventory_cost BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;
END $$;
