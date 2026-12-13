CREATE TABLE "ClinicalOrderCatalogVersion"(id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"catalogId" text NOT NULL,version integer NOT NULL CHECK(version>0),code text NOT NULL CHECK(code~'^[A-Z0-9][A-Z0-9._-]{0,39}$'),name text NOT NULL CHECK(length(btrim(name)) BETWEEN 3 AND 160),kind text NOT NULL CHECK(kind IN ('INTERNAL_TEST','EXTERNAL_TEST')),instructions text NOT NULL,active boolean NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),UNIQUE("practiceId","catalogId",version),UNIQUE("practiceId","actorId","operationKey"));
CREATE INDEX "ClinicalOrderCatalogVersion_practiceId_catalogId_idx" ON "ClinicalOrderCatalogVersion"("practiceId","catalogId");
CREATE TABLE "ClinicalOrder"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"encounterId" text,"catalogVersionId" text NOT NULL,status text NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','RESULTS_RECEIVED','CANCELLED')),version integer NOT NULL DEFAULT 1 CHECK(version>0),data jsonb NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),"updatedAt" timestamp(3) NOT NULL,UNIQUE("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),FOREIGN KEY("practiceId","encounterId") REFERENCES "Encounter"("practiceId",id),FOREIGN KEY("practiceId","catalogVersionId") REFERENCES "ClinicalOrderCatalogVersion"("practiceId",id));
CREATE INDEX "ClinicalOrder_practiceId_patientId_createdAt_idx" ON "ClinicalOrder"("practiceId","patientId","createdAt");
CREATE TABLE "ClinicalOrderEvent"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"orderId" text NOT NULL,version integer NOT NULL,kind text NOT NULL CHECK(kind IN ('CREATED','RESULT_ADDED','RESULT_VOIDED','CANCELLED')),"targetResultId" text,snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"operationKey" text NOT NULL,fingerprint text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),UNIQUE("practiceId","orderId",version),UNIQUE("practiceId","actorId","operationKey"),FOREIGN KEY("practiceId","orderId") REFERENCES "ClinicalOrder"("practiceId",id),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id));
CREATE INDEX "ClinicalOrderEvent_practiceId_patientId_createdAt_idx" ON "ClinicalOrderEvent"("practiceId","patientId","createdAt");
CREATE TABLE "ClinicalOrderResult"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"orderId" text NOT NULL,"eventId" text NOT NULL,title text NOT NULL CHECK(length(btrim(title)) BETWEEN 3 AND 200),text text NOT NULL,"sourceLabel" text NOT NULL CHECK(length(btrim("sourceLabel")) BETWEEN 3 AND 300),"observedOn" text NOT NULL,"documentId" text,"documentSnapshot" jsonb,"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("practiceId",id),UNIQUE("practiceId","eventId"),FOREIGN KEY("practiceId","orderId") REFERENCES "ClinicalOrder"("practiceId",id),FOREIGN KEY("practiceId","eventId") REFERENCES "ClinicalOrderEvent"("practiceId",id) DEFERRABLE INITIALLY DEFERRED,FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),FOREIGN KEY("practiceId","documentId") REFERENCES "Document"("practiceId",id),CHECK(length(btrim(text))>0 OR "documentId" IS NOT NULL));
CREATE INDEX "ClinicalOrderResult_practiceId_patientId_orderId_idx" ON "ClinicalOrderResult"("practiceId","patientId","orderId");
ALTER TABLE "ClinicalOrderEvent" ADD FOREIGN KEY("practiceId","targetResultId") REFERENCES "ClinicalOrderResult"("practiceId",id) DEFERRABLE INITIALLY DEFERRED;
CREATE FUNCTION clinical_order_access(p text, mode text DEFAULT 'read') RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=p AND m."userId"=current_setting('app.clinical_order_actor',true) AND m.active AND u.active AND (CASE mode WHEN 'catalog' THEN 'ADMIN'=ANY(m.roles) WHEN 'clinician' THEN 'OPTOMETRIST'=ANY(m.roles) ELSE m.roles && ARRAY['OPTOMETRIST','TECHNICIAN']::"Role"[] END)) $$;
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['ClinicalOrderCatalogVersion','ClinicalOrder','ClinicalOrderEvent','ClinicalOrderResult'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY clinical_order_read ON %I FOR SELECT USING("practiceId"=current_setting(''app.tenant_id'',true) AND (clinical_order_access("practiceId") %s))',t,CASE WHEN t='ClinicalOrderCatalogVersion' THEN 'OR clinical_order_access("practiceId",''catalog'')' ELSE '' END);
 EXECUTE format('CREATE POLICY clinical_order_insert ON %I FOR INSERT WITH CHECK("practiceId"=current_setting(''app.tenant_id'',true) AND clinical_order_access("practiceId",%L))',t,CASE WHEN t='ClinicalOrderCatalogVersion' THEN 'catalog' ELSE 'read' END);
 IF t<>'ClinicalOrder' THEN EXECUTE format('CREATE TRIGGER clinical_order_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;END $$;
CREATE POLICY clinical_order_update ON "ClinicalOrder" FOR UPDATE USING("practiceId"=current_setting('app.tenant_id',true) AND clinical_order_access("practiceId")) WITH CHECK(clinical_order_access("practiceId"));
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "ClinicalOrder" TO iris_app;END IF;END $$;
CREATE FUNCTION clinical_catalog_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE prev "ClinicalOrderCatalogVersion";BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':clinical-order-catalog'));
 IF NOT clinical_order_access(NEW."practiceId",'catalog') OR NEW."actorId"<>current_setting('app.clinical_order_actor',true) THEN RAISE EXCEPTION 'Catalog changes require active administrator attribution';END IF;
 SELECT * INTO prev FROM "ClinicalOrderCatalogVersion" WHERE "practiceId"=NEW."practiceId" AND "catalogId"=NEW."catalogId" ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(prev.version,0)+1 OR (prev.id IS NOT NULL AND prev.code<>NEW.code) THEN RAISE EXCEPTION 'Preserve catalog code and next version';END IF;
 IF EXISTS(SELECT FROM "ClinicalOrderCatalogVersion" WHERE "practiceId"=NEW."practiceId" AND code=NEW.code AND "catalogId"<>NEW."catalogId") THEN RAISE EXCEPTION 'Catalog code already exists';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER clinical_catalog_guard BEFORE INSERT ON "ClinicalOrderCatalogVersion" FOR EACH ROW EXECUTE FUNCTION clinical_catalog_guard();
CREATE FUNCTION clinical_order_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE c "ClinicalOrderCatalogVersion";e "Encounter";BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Retain original order history';END IF;
 PERFORM id FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId" FOR UPDATE;
 IF TG_OP='INSERT' THEN
 IF NOT clinical_order_access(NEW."practiceId",'clinician') OR NEW.version<>1 OR NEW.status<>'OPEN' THEN RAISE EXCEPTION 'Only clinicians create open orders';END IF;
 SELECT * INTO c FROM "ClinicalOrderCatalogVersion" WHERE "practiceId"=NEW."practiceId" AND id=NEW."catalogVersionId";
 IF c.id IS NULL OR NOT c.active OR EXISTS(SELECT FROM "ClinicalOrderCatalogVersion" WHERE "practiceId"=c."practiceId" AND "catalogId"=c."catalogId" AND version>c.version) OR NEW.data->'catalog' IS DISTINCT FROM jsonb_build_object('id',c.id,'catalogId',c."catalogId",'version',c.version,'code',c.code,'name',c.name,'kind',c.kind,'instructions',c.instructions) THEN RAISE EXCEPTION 'Choose the current active catalog version with exact evidence';END IF;
 IF NEW."encounterId" IS NOT NULL THEN
 SELECT * INTO e FROM "Encounter" WHERE "practiceId"=NEW."practiceId" AND id=NEW."encounterId";
 IF e.id IS NULL OR e."patientId"<>NEW."patientId" OR NEW.data->'encounter' IS DISTINCT FROM jsonb_build_object('id',e.id,'version',e.version,'status',e.status,'createdAt',to_char(e."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) THEN RAISE EXCEPTION 'Encounter must match the patient and reviewed visit version';END IF;
 ELSIF NEW.data->'encounter'<>'null'::jsonb THEN RAISE EXCEPTION 'Unlinked order cannot claim encounter evidence';END IF;
 IF NEW.data->>'eye' NOT IN ('OD','OS','OU','NA') OR NEW.data->>'priority' NOT IN ('ROUTINE','URGENT') OR length(btrim(NEW.data->>'indication'))<3 OR NEW.data->'orderedBy'->>'id' IS DISTINCT FROM current_setting('app.clinical_order_actor',true) THEN RAISE EXCEPTION 'Order requires explicit eye, priority, indication and ordering clinician';END IF;
 ELSE
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."patientId"<>OLD."patientId" OR NEW."encounterId" IS DISTINCT FROM OLD."encounterId" OR NEW."catalogVersionId"<>OLD."catalogVersionId" OR NEW.data<>OLD.data OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 OR OLD.status='CANCELLED' THEN RAISE EXCEPTION 'Preserve original order and next version; cancelled orders are terminal';END IF;
 END IF;RETURN NEW;END $$;
CREATE TRIGGER clinical_order_guard BEFORE INSERT OR UPDATE OR DELETE ON "ClinicalOrder" FOR EACH ROW EXECUTE FUNCTION clinical_order_guard();
CREATE FUNCTION clinical_order_json(o "ClinicalOrder") RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT to_jsonb(o)||jsonb_build_object('createdAt',to_char(o."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'updatedAt',to_char(o."updatedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) $$;
CREATE FUNCTION clinical_order_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "ClinicalOrder";prev jsonb;r "ClinicalOrderResult";BEGIN
 SELECT * INTO o FROM "ClinicalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 IF o.id IS NULL OR o."patientId"<>NEW."patientId" OR o.version<>NEW.version OR NEW."actorId"<>current_setting('app.clinical_order_actor',true) OR NOT clinical_order_access(NEW."practiceId",CASE WHEN NEW.kind='RESULT_ADDED' THEN 'read' ELSE 'clinician' END) OR NEW.snapshot->'after' IS DISTINCT FROM clinical_order_json(o) THEN RAISE EXCEPTION 'Order event requires matching patient, actor, version and resulting evidence';END IF;
 SELECT snapshot->'after' INTO prev FROM "ClinicalOrderEvent" WHERE "practiceId"=NEW."practiceId" AND "orderId"=NEW."orderId" AND version=NEW.version-1;
 IF NEW.version=1 THEN IF NEW.kind<>'CREATED' OR NEW.snapshot->'before' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'New order requires creation evidence';END IF;
 ELSIF prev IS NULL OR NEW.kind='CREATED' OR NEW.snapshot->'before' IS DISTINCT FROM prev THEN RAISE EXCEPTION 'Event must preserve exact previous order evidence';END IF;
 IF NEW.kind='CANCELLED' AND o.status<>'CANCELLED' OR NEW.kind<>'CANCELLED' AND o.status='CANCELLED' THEN RAISE EXCEPTION 'Cancellation status must match its event';END IF;
 IF NEW.kind='RESULT_VOIDED' THEN
 SELECT * INTO r FROM "ClinicalOrderResult" WHERE "practiceId"=NEW."practiceId" AND id=NEW."targetResultId" AND "orderId"=o.id AND "patientId"=o."patientId";
 IF r.id IS NULL OR EXISTS(SELECT FROM "ClinicalOrderEvent" WHERE "practiceId"=NEW."practiceId" AND "targetResultId"=r.id AND kind='RESULT_VOIDED') THEN RAISE EXCEPTION 'Choose a retained current result from this order';END IF;
 ELSIF NEW."targetResultId" IS NOT NULL THEN RAISE EXCEPTION 'Only result correction references a target result';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER clinical_order_event_guard BEFORE INSERT ON "ClinicalOrderEvent" FOR EACH ROW EXECUTE FUNCTION clinical_order_event_guard();
CREATE FUNCTION clinical_result_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "ClinicalOrder";d "Document";BEGIN
 SELECT * INTO o FROM "ClinicalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";
 IF o.id IS NULL OR o."patientId"<>NEW."patientId" OR o.status='CANCELLED' OR NOT clinical_order_access(NEW."practiceId") OR NEW."actorId"<>current_setting('app.clinical_order_actor',true) THEN RAISE EXCEPTION 'Result requires its patient, open order and active clinical actor';END IF;
 IF NEW."observedOn"<>'' AND (NEW."observedOn"!~'^\d{4}-\d{2}-\d{2}$' OR to_char(NEW."observedOn"::date,'YYYY-MM-DD')<>NEW."observedOn") THEN RAISE EXCEPTION 'Record a valid result observation date';END IF;
 IF NEW."documentId" IS NOT NULL THEN
 SELECT * INTO d FROM "Document" WHERE "practiceId"=NEW."practiceId" AND id=NEW."documentId" FOR SHARE;
 IF d.id IS NULL OR d."patientId"<>NEW."patientId" OR d.status<>'CLEAN' OR d.category<>'CLINICAL' OR NEW."documentSnapshot" IS DISTINCT FROM jsonb_build_object('id',d.id,'name',d.name,'sha256',d.sha256,'mimeType',d."mimeType",'size',d.size,'status',d.status,'category',d.category) THEN RAISE EXCEPTION 'Link only clean clinical documents belonging to the order patient';END IF;
 ELSIF NEW."documentSnapshot" IS NOT NULL THEN RAISE EXCEPTION 'Document evidence requires a linked document';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER clinical_result_guard BEFORE INSERT ON "ClinicalOrderResult" FOR EACH ROW EXECUTE FUNCTION clinical_result_guard();
CREATE FUNCTION clinical_order_evidence_required() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE o "ClinicalOrder";ev "ClinicalOrderEvent";received integer;BEGIN
 IF TG_TABLE_NAME='ClinicalOrder' THEN SELECT * INTO o FROM "ClinicalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW.id;SELECT * INTO ev FROM "ClinicalOrderEvent" WHERE "practiceId"=NEW."practiceId" AND "orderId"=NEW.id AND version=NEW.version;
 ELSIF TG_TABLE_NAME='ClinicalOrderResult' THEN SELECT * INTO o FROM "ClinicalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId"; SELECT * INTO ev FROM "ClinicalOrderEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."eventId";
 ELSE o:=NULL;SELECT * INTO o FROM "ClinicalOrder" WHERE "practiceId"=NEW."practiceId" AND id=NEW."orderId";ev:=NEW;END IF;
 IF ev.id IS NULL OR ev.snapshot->'after' IS DISTINCT FROM clinical_order_json(o) THEN RAISE EXCEPTION 'Order mutation requires atomic complete event evidence';END IF;
 IF ev.kind='RESULT_ADDED' THEN
 IF NOT EXISTS(SELECT FROM "ClinicalOrderResult" r WHERE r."practiceId"=ev."practiceId" AND r."eventId"=ev.id AND r."orderId"=ev."orderId" AND r."patientId"=ev."patientId" AND r."actorId"=ev."actorId" AND ev.snapshot->'result'=(to_jsonb(r)||jsonb_build_object('createdAt',to_char(r."createdAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))) THEN RAISE EXCEPTION 'Result receipt requires exact original result evidence';END IF;
 ELSIF TG_TABLE_NAME='ClinicalOrderResult' THEN RAISE EXCEPTION 'Result insert requires a result receipt event';END IF;
 SELECT count(*) INTO received FROM "ClinicalOrderResult" r WHERE r."practiceId"=o."practiceId" AND r."orderId"=o.id AND NOT EXISTS(SELECT FROM "ClinicalOrderEvent" v WHERE v."practiceId"=r."practiceId" AND v."targetResultId"=r.id AND v.kind='RESULT_VOIDED');
 IF o.status<>'CANCELLED' AND o.status<>(CASE WHEN received>0 THEN 'RESULTS_RECEIVED' ELSE 'OPEN' END) THEN RAISE EXCEPTION 'Order status must reflect retained result receipts without asserting clinical review';END IF;
 RETURN NULL;END $$;
CREATE CONSTRAINT TRIGGER clinical_order_evidence AFTER INSERT OR UPDATE ON "ClinicalOrder" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION clinical_order_evidence_required();
CREATE CONSTRAINT TRIGGER clinical_order_event_evidence AFTER INSERT ON "ClinicalOrderEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION clinical_order_evidence_required();
CREATE CONSTRAINT TRIGGER clinical_order_result_evidence AFTER INSERT ON "ClinicalOrderResult" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION clinical_order_evidence_required();
