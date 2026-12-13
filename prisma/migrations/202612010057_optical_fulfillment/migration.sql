CREATE TABLE "OpticalOrder"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"prescriptionId" text NOT NULL,"remakeOfId" text,status text NOT NULL DEFAULT 'QUOTE' CHECK(status IN ('QUOTE','ORDERED','IN_LAB','READY','DELIVERED','CANCELLED','RETURNED')),version integer NOT NULL DEFAULT 1 CHECK(version>0),data jsonb NOT NULL,"invoiceId" text,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),"updatedAt" timestamp(3) NOT NULL,UNIQUE("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),FOREIGN KEY("practiceId","prescriptionId") REFERENCES "Prescription"("practiceId",id),FOREIGN KEY("practiceId","remakeOfId") REFERENCES "OpticalOrder"("practiceId",id),FOREIGN KEY("practiceId","invoiceId","patientId") REFERENCES "BillingInvoice"("practiceId",id,"patientId"));
CREATE INDEX "OpticalOrder_practiceId_patientId_idx" ON "OpticalOrder"("practiceId","patientId");
CREATE INDEX "OpticalOrder_practiceId_status_createdAt_idx" ON "OpticalOrder"("practiceId",status,"createdAt");
CREATE TABLE "OpticalEvent"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"orderId" text NOT NULL,version integer NOT NULL,kind text NOT NULL CHECK(kind IN ('QUOTE','ISSUE','IN_LAB','READY','DELIVERED','CANCEL','RETURN')),snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),reference text NOT NULL,"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),UNIQUE("practiceId","orderId",version),UNIQUE("practiceId","actorId","operationKey"),FOREIGN KEY("practiceId","orderId") REFERENCES "OpticalOrder"("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id));
CREATE INDEX "OpticalEvent_practiceId_patientId_createdAt_idx" ON "OpticalEvent"("practiceId","patientId","createdAt");
CREATE TABLE "OpticalReservation"(id text PRIMARY KEY,"practiceId" text NOT NULL,"orderId" text NOT NULL,"eventId" text NOT NULL,"lineId" text NOT NULL,"stockId" text NOT NULL,"lotId" text NOT NULL DEFAULT '',quantity integer NOT NULL CHECK(quantity<>0),"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId","eventId","lineId"),FOREIGN KEY("practiceId","orderId") REFERENCES "OpticalOrder"("practiceId",id),FOREIGN KEY("practiceId","eventId") REFERENCES "OpticalEvent"("practiceId",id) DEFERRABLE INITIALLY DEFERRED,FOREIGN KEY("practiceId","stockId") REFERENCES "InventoryStock"("practiceId",id));
CREATE INDEX "OpticalReservation_practiceId_stockId_lotId_idx" ON "OpticalReservation"("practiceId","stockId","lotId");
CREATE INDEX "OpticalReservation_practiceId_orderId_idx" ON "OpticalReservation"("practiceId","orderId");
CREATE FUNCTION optical_access(p text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=p AND m."userId"=current_setting('app.optical_actor_id',true) AND m.active AND u.active AND m.roles && ARRAY['ADMIN','FRONT_DESK','OPTOMETRIST']::"Role"[]) $$;
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['OpticalOrder','OpticalEvent','OpticalReservation'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 IF t='OpticalReservation' THEN EXECUTE format('CREATE POLICY optical_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 ELSE EXECUTE format('CREATE POLICY optical_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND (optical_access("practiceId") OR (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL AND EXISTS(SELECT 1 FROM "Membership" m WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND ''ADMIN''=ANY(m.roles)))))',t);END IF;
 EXECUTE format('CREATE POLICY optical_insert ON %I FOR INSERT WITH CHECK("practiceId"=current_setting(''app.tenant_id'',true) AND optical_access("practiceId"))',t);
 IF t<>'OpticalOrder' THEN EXECUTE format('CREATE TRIGGER optical_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;END $$;
CREATE POLICY optical_update ON "OpticalOrder" FOR UPDATE USING("practiceId"=current_setting('app.tenant_id',true) AND optical_access("practiceId")) WITH CHECK(optical_access("practiceId"));
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "OpticalOrder" TO iris_app;END IF;END $$;
CREATE FUNCTION optical_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE p "Prescription";BEGIN
 IF TG_OP='DELETE' OR NOT optical_access(NEW."practiceId") THEN RAISE EXCEPTION 'Optical records require active dispensing staff and retained history';END IF;
 SELECT * INTO p FROM "Prescription" WHERE "practiceId"=NEW."practiceId" AND id=NEW."prescriptionId";
 IF p.id IS NULL OR p."patientId"<>NEW."patientId" THEN RAISE EXCEPTION 'Prescription must belong to the order patient';END IF;
 IF TG_OP='INSERT' THEN IF NEW.version<>1 OR NEW.status<>'QUOTE' OR NEW."invoiceId" IS NOT NULL THEN RAISE EXCEPTION 'Optical orders start as unbilled quotes';END IF;
 ELSE
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."createdAt"<>OLD."createdAt" OR NEW."remakeOfId" IS DISTINCT FROM OLD."remakeOfId" OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'Preserve order identity and next version';END IF;
 IF OLD.status<>'QUOTE' AND (NEW.data<>OLD.data OR NEW."prescriptionId"<>OLD."prescriptionId" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId") THEN RAISE EXCEPTION 'Issued selection, prescription and invoice are immutable';END IF;
 IF NOT ((OLD.status='QUOTE' AND NEW.status IN ('QUOTE','ORDERED','CANCELLED')) OR (OLD.status='ORDERED' AND NEW.status IN ('IN_LAB','READY','CANCELLED')) OR (OLD.status='IN_LAB' AND NEW.status IN ('READY','CANCELLED')) OR (OLD.status='READY' AND NEW.status IN ('DELIVERED','CANCELLED')) OR (OLD.status='DELIVERED' AND NEW.status='RETURNED')) THEN RAISE EXCEPTION 'Invalid optical transition';END IF;
 END IF;
 IF NEW.status NOT IN ('QUOTE','CANCELLED') AND NEW."invoiceId" IS NULL THEN RAISE EXCEPTION 'Issued optical orders require a linked invoice';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER optical_order_guard BEFORE INSERT OR UPDATE OR DELETE ON "OpticalOrder" FOR EACH ROW EXECUTE FUNCTION optical_order_guard();
CREATE FUNCTION optical_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "OpticalOrder";BEGIN
 IF NOT optical_access(NEW."practiceId") OR NEW."actorId"<>current_setting('app.optical_actor_id',true) THEN RAISE EXCEPTION 'Optical actor must match active dispensing staff';END IF;
 SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 IF o.id IS NULL OR o."patientId"<>NEW."patientId" OR o.version<>NEW.version OR NEW.snapshot->'after' IS DISTINCT FROM (to_jsonb(o)||jsonb_build_object('createdAt',to_char(o."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'updatedAt',to_char(o."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) THEN RAISE EXCEPTION 'Optical event requires exact resulting order evidence';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER optical_event_guard BEFORE INSERT ON "OpticalEvent" FOR EACH ROW EXECUTE FUNCTION optical_event_guard();
CREATE FUNCTION optical_event_required() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM "OpticalEvent" WHERE "practiceId"=NEW."practiceId" AND "orderId"=NEW.id AND version=NEW.version) THEN RAISE EXCEPTION 'Optical order change requires atomic event evidence';END IF;RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER optical_event_required AFTER INSERT OR UPDATE ON "OpticalOrder" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_event_required();
CREATE FUNCTION optical_reservation_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "OpticalOrder";line jsonb;held bigint;physical bigint;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':inventory'));
 SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 SELECT x INTO line FROM jsonb_array_elements(o.data->'lines') x WHERE x->>'id'=NEW."lineId";
 IF line IS NULL OR line->>'stockId'<>NEW."stockId" OR COALESCE(line->>'lotId','')<>NEW."lotId" THEN RAISE EXCEPTION 'Reservation must match exact order stock and lot';END IF;
 SELECT COALESCE(sum(quantity),0) INTO held FROM "OpticalReservation" WHERE "practiceId"=NEW."practiceId" AND "orderId"=NEW."orderId" AND "lineId"=NEW."lineId";
 IF NEW.quantity>0 THEN
 IF o.status<>'ORDERED' OR held<>0 OR NEW.quantity<>(line->>'quantity')::integer THEN RAISE EXCEPTION 'Reserve exactly the issued order quantity';END IF;
 ELSE IF held+NEW.quantity<>0 THEN RAISE EXCEPTION 'Release exactly the remaining order reservation';END IF;END IF;
 RETURN NEW;END $$;
CREATE TRIGGER optical_reservation_guard BEFORE INSERT ON "OpticalReservation" FOR EACH ROW EXECUTE FUNCTION optical_reservation_guard();
CREATE FUNCTION optical_stock_protect() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s text;book bigint;assigned bigint;held bigint;lot record;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':inventory'));
 s:=NEW."stockId";
 SELECT COALESCE(sum(quantity),0) INTO book FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=s;
 IF TG_TABLE_NAME='InventoryMovement' THEN book:=book+NEW.quantity;END IF;
 SELECT COALESCE(sum(quantity),0) INTO held FROM "OpticalReservation" WHERE "practiceId"=NEW."practiceId" AND "stockId"=s;
 IF book<held THEN RAISE EXCEPTION 'Stock is reserved for optical orders; release or resolve the order first';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER optical_stock_protect BEFORE INSERT ON "InventoryMovement" FOR EACH ROW EXECUTE FUNCTION optical_stock_protect();
CREATE FUNCTION optical_bucket_protect() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE book bigint;assigned bigint;unassignedHeld bigint;bucket record;e "OpticalEvent";BEGIN
 SELECT COALESCE(sum(quantity),0) INTO book FROM "InventoryMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId";
 SELECT COALESCE(sum(quantity),0) INTO assigned FROM "InventoryLotMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId";
 SELECT COALESCE(sum(quantity),0) INTO unassignedHeld FROM "OpticalReservation" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId" AND "lotId"='';
 IF book-assigned<unassignedHeld THEN RAISE EXCEPTION 'Unassigned stock is reserved for optical orders';END IF;
 FOR bucket IN SELECT "lotId",sum(quantity) qty FROM "OpticalReservation" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId" AND "lotId"<>'' GROUP BY "lotId" LOOP
 IF bucket.qty>(SELECT COALESCE(sum(quantity),0) FROM "InventoryLotMovement" WHERE "practiceId"=NEW."practiceId" AND "stockId"=NEW."stockId" AND "lotId"=bucket."lotId") THEN RAISE EXCEPTION 'Lot stock is reserved for optical orders';END IF;
 END LOOP;
 IF TG_TABLE_NAME='OpticalReservation' THEN
 SELECT * INTO e FROM "OpticalEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."eventId";
 IF e.id IS NULL OR e."orderId"<>NEW."orderId" OR (NEW.quantity>0 AND e.kind<>'ISSUE') OR (NEW.quantity<0 AND e.kind NOT IN ('CANCEL','DELIVERED')) THEN RAISE EXCEPTION 'Reservation change requires its matching optical event';END IF;
 END IF;RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER optical_bucket_reservation AFTER INSERT ON "OpticalReservation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_bucket_protect();
CREATE CONSTRAINT TRIGGER optical_bucket_movement AFTER INSERT ON "InventoryMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_bucket_protect();
CREATE CONSTRAINT TRIGGER optical_bucket_lot AFTER INSERT ON "InventoryLotMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_bucket_protect();
CREATE FUNCTION optical_reconcile_order() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "OpticalOrder";l jsonb;held bigint;i "BillingInvoice";BEGIN
 IF TG_TABLE_NAME='BillingInvoice' THEN SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND "invoiceId"=NEW.id;IF o.id IS NULL THEN RETURN NULL;END IF;
 ELSIF TG_TABLE_NAME='OpticalEvent' THEN SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 ELSE SELECT * INTO o FROM "OpticalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW.id;END IF;
 FOR l IN SELECT * FROM jsonb_array_elements(o.data->'lines') LOOP
 SELECT COALESCE(sum(quantity),0) INTO held FROM "OpticalReservation" WHERE "practiceId"=o."practiceId" AND "orderId"=o.id AND "lineId"=l->>'id';
 IF held<>(CASE WHEN o.status IN ('ORDERED','IN_LAB','READY') AND COALESCE(l->>'stockId','')<>'' THEN (l->>'quantity')::integer ELSE 0 END) THEN RAISE EXCEPTION 'Optical order and stock holds must reconcile atomically';END IF;
 END LOOP;
 IF o."invoiceId" IS NOT NULL THEN
 SELECT * INTO i FROM "BillingInvoice" WHERE "practiceId"=o."practiceId" AND id=o."invoiceId";
 IF i."patientId"<>o."patientId" OR i."totalMinor"<>(o.data->>'totalMinor')::integer OR i.status<>(CASE WHEN o.status IN ('CANCELLED','RETURNED') THEN 'VOID' ELSE 'ISSUED' END) THEN RAISE EXCEPTION 'Resolve optical order cancellation/return with its linked invoice';END IF;
 END IF;RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER optical_reconcile_order AFTER INSERT OR UPDATE ON "OpticalOrder" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_reconcile_order();
CREATE CONSTRAINT TRIGGER optical_reconcile_event AFTER INSERT ON "OpticalEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_reconcile_order();
CREATE CONSTRAINT TRIGGER optical_reconcile_invoice AFTER UPDATE ON "BillingInvoice" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION optical_reconcile_order();
