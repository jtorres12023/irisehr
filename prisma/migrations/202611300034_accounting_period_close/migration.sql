CREATE TABLE "AccountingPeriod" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),name text NOT NULL CHECK(length(name) BETWEEN 3 AND 100),"from" text NOT NULL CHECK("from" ~ '^\d{4}-\d{2}-\d{2}$'),through text NOT NULL CHECK(through ~ '^\d{4}-\d{2}-\d{2}$'),timezone text NOT NULL,state text NOT NULL DEFAULT 'OPEN' CHECK(state IN ('OPEN','CLOSED')),version integer NOT NULL DEFAULT 1 CHECK(version>0),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" timestamp(3) NOT NULL,
 CHECK("from"<=through),UNIQUE("practiceId",id),UNIQUE("practiceId","from",through)
);
CREATE INDEX "AccountingPeriod_practiceId_from_idx" ON "AccountingPeriod"("practiceId","from");
CREATE TABLE "AccountingPeriodEvent" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"periodId" text NOT NULL,version integer NOT NULL CHECK(version>0),kind text NOT NULL CHECK(kind IN ('CREATE','SNAPSHOT','CLOSE','REOPEN')),fingerprint text NOT NULL,snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId",id),FOREIGN KEY("practiceId","periodId") REFERENCES "AccountingPeriod"("practiceId",id)
);
CREATE UNIQUE INDEX accounting_period_transition_unique ON "AccountingPeriodEvent"("practiceId","periodId",version) WHERE kind IN ('CREATE','CLOSE','REOPEN');
CREATE INDEX "AccountingPeriodEvent_practiceId_periodId_createdAt_idx" ON "AccountingPeriodEvent"("practiceId","periodId","createdAt");
-- Minimal lock metadata is tenant-readable so billing and portal source writers can enforce the boundary without accessing accounting evidence.
CREATE TABLE "AccountingPeriodLock" (
 "periodId" text PRIMARY KEY,"practiceId" text NOT NULL,"from" text NOT NULL,through text NOT NULL,timezone text NOT NULL,UNIQUE("practiceId","periodId"),FOREIGN KEY("practiceId","periodId") REFERENCES "AccountingPeriod"("practiceId",id)
);
CREATE FUNCTION accounting_period_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Accounting periods cannot be deleted'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':accounting'));
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'OPEN' OR NEW.version<>1 THEN RAISE EXCEPTION 'New periods must start open at version one'; END IF;
  IF EXISTS(SELECT 1 FROM "AccountingPeriod" WHERE "practiceId"=NEW."practiceId" AND "from"<=NEW.through AND through>=NEW."from") THEN RAISE EXCEPTION 'Accounting periods cannot overlap'; END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW.name<>OLD.name OR NEW."from"<>OLD."from" OR NEW.through<>OLD.through OR NEW.timezone<>OLD.timezone OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 OR NEW.state=OLD.state THEN RAISE EXCEPTION 'Period identity is fixed; close/reopen requires the next version'; END IF;
 END IF;
 IF NEW.state='CLOSED' AND NEW.through>=(CURRENT_TIMESTAMP AT TIME ZONE NEW.timezone)::date::text THEN RAISE EXCEPTION 'Only elapsed clinic dates can be closed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_version BEFORE INSERT OR UPDATE OR DELETE ON "AccountingPeriod" FOR EACH ROW EXECUTE FUNCTION accounting_period_version();
CREATE FUNCTION accounting_period_lock_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE p "AccountingPeriod"; BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Period locks are derived from close/reopen transitions'; END IF;
 IF TG_OP='DELETE' THEN
 SELECT * INTO p FROM "AccountingPeriod" WHERE id=OLD."periodId" AND "practiceId"=OLD."practiceId";
 IF p.state IS DISTINCT FROM 'OPEN' THEN RAISE EXCEPTION 'A closed period lock cannot be removed'; END IF;RETURN OLD;
 END IF;
 SELECT * INTO p FROM "AccountingPeriod" WHERE id=NEW."periodId" AND "practiceId"=NEW."practiceId";
 IF p.state IS DISTINCT FROM 'CLOSED' OR NEW."from"<>p."from" OR NEW.through<>p.through OR NEW.timezone<>p.timezone THEN RAISE EXCEPTION 'Lock metadata must match its closed period'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON "AccountingPeriodLock" FOR EACH ROW EXECUTE FUNCTION accounting_period_lock_guard();
CREATE FUNCTION accounting_period_sync_lock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.state='CLOSED' THEN INSERT INTO "AccountingPeriodLock"("periodId","practiceId","from",through,timezone) VALUES(NEW.id,NEW."practiceId",NEW."from",NEW.through,NEW.timezone);
 ELSE DELETE FROM "AccountingPeriodLock" WHERE "practiceId"=NEW."practiceId" AND "periodId"=NEW.id; END IF;RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_sync_lock AFTER INSERT OR UPDATE ON "AccountingPeriod" FOR EACH ROW EXECUTE FUNCTION accounting_period_sync_lock();
CREATE FUNCTION accounting_period_history() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE expected text; BEGIN
 expected:=CASE WHEN NEW.version=1 THEN 'CREATE' WHEN NEW.state='CLOSED' THEN 'CLOSE' ELSE 'REOPEN' END;
 IF NOT EXISTS(SELECT 1 FROM "AccountingPeriodEvent" WHERE "practiceId"=NEW."practiceId" AND "periodId"=NEW.id AND version=NEW.version AND kind=expected AND "actorName"=NEW."actorName") THEN RAISE EXCEPTION 'Period transitions require attributed immutable history'; END IF;
 IF (NEW.state='CLOSED') IS DISTINCT FROM EXISTS(SELECT 1 FROM "AccountingPeriodLock" WHERE "practiceId"=NEW."practiceId" AND "periodId"=NEW.id) THEN RAISE EXCEPTION 'Period close state and lock must agree'; END IF;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER accounting_period_history AFTER INSERT OR UPDATE ON "AccountingPeriod" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_period_history();
CREATE FUNCTION accounting_period_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE p "AccountingPeriod"; BEGIN
 SELECT * INTO p FROM "AccountingPeriod" WHERE id=NEW."periodId" AND "practiceId"=NEW."practiceId";
 IF p.version IS DISTINCT FROM NEW.version OR (NEW.kind='CLOSE' AND p.state<>'CLOSED') OR (NEW.kind IN ('CREATE','REOPEN','SNAPSHOT') AND p.state<>'OPEN') THEN RAISE EXCEPTION 'Period event must match the reviewed current state/version'; END IF;
 IF NEW.kind IN ('CLOSE','SNAPSHOT') AND (NEW.snapshot->>'schemaVersion' IS DISTINCT FROM '1' OR NEW.snapshot->>'practiceId' IS DISTINCT FROM NEW."practiceId" OR NEW.snapshot->'period'->>'id' IS DISTINCT FROM NEW."periodId" OR NEW.snapshot->>'fingerprint' IS DISTINCT FROM NEW.fingerprint) THEN RAISE EXCEPTION 'Period capture requires its frozen review evidence'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_event_guard BEFORE INSERT ON "AccountingPeriodEvent" FOR EACH ROW EXECUTE FUNCTION accounting_period_event_guard();
CREATE TRIGGER immutable_accounting_period_event BEFORE UPDATE OR DELETE ON "AccountingPeriodEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION assert_accounting_period_open(p text,d text,t timestamp DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(p||':accounting'));
 IF EXISTS(SELECT 1 FROM "AccountingPeriodLock" l WHERE l."practiceId"=p AND ((d IS NOT NULL AND d BETWEEN l."from" AND l.through) OR (t IS NOT NULL AND t >= ((l."from"||' 00:00:00')::timestamp AT TIME ZONE l.timezone) AT TIME ZONE 'UTC' AND t < (((l.through::date+1)::text||' 00:00:00')::timestamp AT TIME ZONE l.timezone) AT TIME ZONE 'UTC'))) THEN RAISE EXCEPTION 'Accounting period is closed; reopen it through the reviewed workflow before changing dated evidence'; END IF;
END $$;
CREATE FUNCTION accounting_period_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE parent_at timestamp; BEGIN
 PERFORM assert_accounting_period_open(NEW."practiceId",NULL,NEW."createdAt");
 IF TG_TABLE_NAME IN ('BillingEntry','BillingAllocation') THEN SELECT "createdAt" INTO parent_at FROM "BillingOperation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."operationId";
 ELSIF TG_TABLE_NAME='InventoryReceiptLine' THEN SELECT "createdAt" INTO parent_at FROM "InventoryReceipt" WHERE "practiceId"=NEW."practiceId" AND id=NEW."receiptId"; END IF;
 IF parent_at IS NOT NULL THEN PERFORM assert_accounting_period_open(NEW."practiceId",NULL,parent_at); END IF;RETURN NEW;
END $$;
CREATE FUNCTION accounting_period_journal_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE recorded timestamp; BEGIN
 IF NEW."sourceKind"='BILLING_OPERATION' THEN SELECT "createdAt" INTO recorded FROM "BillingOperation" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId";
 ELSE SELECT "createdAt" INTO recorded FROM "InventoryReceipt" WHERE id=NEW."sourceId" AND "practiceId"=NEW."practiceId"; END IF;
 PERFORM assert_accounting_period_open(NEW."practiceId",NEW."sourceDate",recorded);RETURN NEW;
END $$;
CREATE TRIGGER accounting_period_journal_guard BEFORE INSERT ON "AccountingJournal" FOR EACH ROW EXECUTE FUNCTION accounting_period_journal_guard();
CREATE FUNCTION accounting_period_bank_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE d text; p text; lid text; mid text; BEGIN
 IF TG_TABLE_NAME='AccountingStatementLine' THEN PERFORM assert_accounting_period_open(NEW."practiceId",NEW."postedOn",NULL);RETURN NEW; END IF;
 IF TG_OP='DELETE' THEN p:=OLD."practiceId";mid:=OLD."matchId";ELSE p:=NEW."practiceId";IF TG_TABLE_NAME='AccountingBankMatch' THEN lid:=NEW."lineId";ELSE mid:=NEW."matchId";END IF;END IF;
 IF mid IS NOT NULL THEN SELECT "lineId" INTO lid FROM "AccountingBankMatch" WHERE "practiceId"=p AND id=mid;END IF;
 SELECT "postedOn" INTO d FROM "AccountingStatementLine" WHERE "practiceId"=p AND id=lid;
 PERFORM assert_accounting_period_open(p,d,NULL);IF TG_OP='DELETE' THEN RETURN OLD;ELSE RETURN NEW;END IF;
END $$;
CREATE TRIGGER accounting_period_bank_row BEFORE INSERT ON "AccountingStatementLine" FOR EACH ROW EXECUTE FUNCTION accounting_period_bank_guard();
CREATE TRIGGER accounting_period_bank_match BEFORE INSERT OR UPDATE ON "AccountingBankMatch" FOR EACH ROW EXECUTE FUNCTION accounting_period_bank_guard();
CREATE TRIGGER accounting_period_bank_leg BEFORE INSERT OR DELETE ON "AccountingBankMatchLeg" FOR EACH ROW EXECUTE FUNCTION accounting_period_bank_guard();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['BillingOperation','BillingEntry','BillingAllocation','InventoryReceipt','InventoryReceiptLine','InventoryMovement','InventoryStock'] LOOP EXECUTE format('CREATE TRIGGER accounting_period_source_guard BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION accounting_period_source_guard()',t);END LOOP;
 FOREACH t IN ARRAY ARRAY['AccountingPeriod','AccountingPeriodEvent','AccountingPeriodLock'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY accounting_admin ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[]))) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[])))',t);
 IF t<>'AccountingPeriodLock' THEN EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
 END LOOP;
 CREATE POLICY tenant_lock_read ON "AccountingPeriodLock" FOR SELECT USING("practiceId"=current_setting('app.tenant_id',true));
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "AccountingPeriod" TO iris_app;GRANT DELETE ON "AccountingPeriodLock" TO iris_app;END IF;
END $$;
