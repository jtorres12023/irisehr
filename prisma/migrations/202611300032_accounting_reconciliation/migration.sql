CREATE TABLE "AccountingStatement" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"accountId" text NOT NULL,reference text NOT NULL CHECK(length(reference) BETWEEN 3 AND 100),"from" text NOT NULL,through text NOT NULL,"openingMinor" bigint NOT NULL,"closingMinor" bigint NOT NULL,"rowCount" integer NOT NULL CHECK("rowCount" BETWEEN 1 AND 500),"contentHash" text NOT NULL,"semanticHash" text NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("from"<=through),UNIQUE("practiceId",id),UNIQUE("practiceId","accountId",reference),UNIQUE("practiceId","accountId","semanticHash"),FOREIGN KEY("practiceId","accountId") REFERENCES "AccountingAccount"("practiceId",id)
);
CREATE INDEX "AccountingStatement_practiceId_createdAt_idx" ON "AccountingStatement"("practiceId","createdAt");
CREATE TABLE "AccountingStatementLine" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"statementId" text NOT NULL,"accountId" text NOT NULL,"transactionId" text NOT NULL CHECK(length("transactionId") BETWEEN 1 AND 100),"postedOn" text NOT NULL,description text NOT NULL CHECK(length(description)<=240),"amountMinor" bigint NOT NULL CHECK("amountMinor"<>0 AND abs("amountMinor")<=9000000000000),
 UNIQUE("practiceId",id),UNIQUE("practiceId","accountId","transactionId"),FOREIGN KEY("practiceId","statementId") REFERENCES "AccountingStatement"("practiceId",id),FOREIGN KEY("practiceId","accountId") REFERENCES "AccountingAccount"("practiceId",id)
);
CREATE INDEX "AccountingStatementLine_practiceId_statementId_idx" ON "AccountingStatementLine"("practiceId","statementId");
CREATE TABLE "AccountingBankMatch" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"lineId" text NOT NULL,active boolean NOT NULL DEFAULT true,version integer NOT NULL DEFAULT 1 CHECK(version>0),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,"updatedAt" timestamp(3) NOT NULL,
 UNIQUE("practiceId",id),UNIQUE("practiceId","lineId"),FOREIGN KEY("practiceId","lineId") REFERENCES "AccountingStatementLine"("practiceId",id)
);
CREATE TABLE "AccountingBankMatchLeg" (
 id text PRIMARY KEY,"practiceId" text NOT NULL,"matchId" text NOT NULL,"journalLineId" text NOT NULL,
 UNIQUE("practiceId",id),UNIQUE("practiceId","journalLineId"),UNIQUE("practiceId","matchId","journalLineId"),FOREIGN KEY("practiceId","matchId") REFERENCES "AccountingBankMatch"("practiceId",id),FOREIGN KEY("practiceId","journalLineId") REFERENCES "AccountingJournalLine"("practiceId",id)
);
CREATE TABLE "AccountingReconciliation" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),kind text NOT NULL CHECK(kind IN ('RECONCILIATION','DAY_CHECK')),"from" text NOT NULL,through text NOT NULL,timezone text NOT NULL,fingerprint text NOT NULL,snapshot jsonb NOT NULL,reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CHECK("from"<=through AND (kind<>'DAY_CHECK' OR "from"=through)),UNIQUE("practiceId",id)
);
CREATE INDEX "AccountingReconciliation_practiceId_createdAt_idx" ON "AccountingReconciliation"("practiceId","createdAt");
CREATE FUNCTION accounting_statement_complete() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "AccountingStatement"; n integer; amount numeric; BEGIN
 IF TG_TABLE_NAME='AccountingStatement' THEN SELECT * INTO s FROM "AccountingStatement" WHERE id=NEW.id AND "practiceId"=NEW."practiceId";
 ELSE SELECT * INTO s FROM "AccountingStatement" WHERE id=NEW."statementId" AND "practiceId"=NEW."practiceId";
 IF NEW."accountId"<>s."accountId" OR NEW."postedOn"<s."from" OR NEW."postedOn">s.through THEN RAISE EXCEPTION 'Statement row account/date does not match its statement'; END IF; END IF;
 SELECT count(*),coalesce(sum("amountMinor"),0) INTO n,amount FROM "AccountingStatementLine" WHERE "practiceId"=s."practiceId" AND "statementId"=s.id;
 IF n<>s."rowCount" OR s."openingMinor"+amount<>s."closingMinor" THEN RAISE EXCEPTION 'Statement must contain every row and reconcile opening plus transactions to closing'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER accounting_statement_complete AFTER INSERT ON "AccountingStatement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_statement_complete();
CREATE CONSTRAINT TRIGGER accounting_statement_line_complete AFTER INSERT ON "AccountingStatementLine" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_statement_complete();
CREATE FUNCTION accounting_match_version() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Matches must be explicitly unmatched with history'; END IF;
 IF NEW.id<>OLD.id OR NEW."practiceId"<>OLD."practiceId" OR NEW."lineId"<>OLD."lineId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.version<>OLD.version+1 OR NEW.active=OLD.active THEN RAISE EXCEPTION 'Match identity is fixed; state changes require the next version'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_match_version BEFORE UPDATE OR DELETE ON "AccountingBankMatch" FOR EACH ROW EXECUTE FUNCTION accounting_match_version();
CREATE FUNCTION accounting_match_leg_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE m "AccountingBankMatch"; b "AccountingStatementLine"; l "AccountingJournalLine"; e "BillingEntry"; root "BillingEntry"; BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Match legs must be explicitly removed and reviewed again'; END IF;
 IF TG_OP='DELETE' THEN SELECT * INTO m FROM "AccountingBankMatch" WHERE id=OLD."matchId" AND "practiceId"=OLD."practiceId"; IF m.active THEN RAISE EXCEPTION 'Unmatch the parent before releasing journal lines'; END IF; RETURN OLD; END IF;
 SELECT * INTO m FROM "AccountingBankMatch" WHERE id=NEW."matchId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO b FROM "AccountingStatementLine" WHERE id=m."lineId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO l FROM "AccountingJournalLine" WHERE id=NEW."journalLineId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO e FROM "BillingEntry" WHERE id=l."sourceId" AND "practiceId"=NEW."practiceId";
 SELECT * INTO root FROM "BillingEntry" WHERE id=e."reversesId" AND "practiceId"=NEW."practiceId";
 IF NOT m.active OR l."accountId" IS DISTINCT FROM b."accountId" OR l."sourceKind"<>'BILLING_ENTRY' OR NOT ((e.kind IN ('PAYMENT','INSURANCE_PAYMENT') AND l."debitMinor">0) OR (e.kind='REVERSAL' AND root.kind IN ('PAYMENT','INSURANCE_PAYMENT') AND l."creditMinor">0 AND l."originalLineId" IS NOT NULL)) THEN RAISE EXCEPTION 'Only receipt-side journal lines in the statement account can be matched'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER accounting_match_leg_guard BEFORE INSERT OR UPDATE OR DELETE ON "AccountingBankMatchLeg" FOR EACH ROW EXECUTE FUNCTION accounting_match_leg_guard();
CREATE FUNCTION accounting_match_balanced() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE m "AccountingBankMatch"; b "AccountingStatementLine"; n integer; amount numeric; p text; mid text; BEGIN
 IF TG_TABLE_NAME='AccountingBankMatch' THEN p:=NEW."practiceId"; mid:=NEW.id;
 ELSIF TG_OP='DELETE' THEN p:=OLD."practiceId"; mid:=OLD."matchId";
 ELSE p:=NEW."practiceId"; mid:=NEW."matchId"; END IF;
 SELECT * INTO m FROM "AccountingBankMatch" WHERE id=mid AND "practiceId"=p;
 SELECT * INTO b FROM "AccountingStatementLine" WHERE id=m."lineId" AND "practiceId"=p;
 SELECT count(*),coalesce(sum(l."debitMinor"-l."creditMinor"),0) INTO n,amount FROM "AccountingBankMatchLeg" g JOIN "AccountingJournalLine" l ON l."practiceId"=g."practiceId" AND l.id=g."journalLineId" WHERE g."practiceId"=p AND g."matchId"=mid;
 IF (m.active AND (n=0 OR n>100 OR amount<>b."amountMinor")) OR (NOT m.active AND n<>0) THEN RAISE EXCEPTION 'Reviewed match must reconcile exact signed cents; inactive matches must release their lines'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER accounting_match_balanced AFTER INSERT OR UPDATE ON "AccountingBankMatch" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_match_balanced();
CREATE CONSTRAINT TRIGGER accounting_match_leg_balanced AFTER INSERT OR DELETE ON "AccountingBankMatchLeg" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounting_match_balanced();
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['AccountingStatement','AccountingStatementLine','AccountingReconciliation'] LOOP EXECUTE format('CREATE TRIGGER immutable_accounting BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t); END LOOP;
 FOREACH t IN ARRAY ARRAY['AccountingStatement','AccountingStatementLine','AccountingBankMatch','AccountingBankMatchLeg','AccountingReconciliation'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY accounting_admin ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[]))) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true) AND EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=current_setting(''app.tenant_id'',true) AND m."userId"=current_setting(''app.accounting_user_id'',true) AND m.active AND u.active AND ''ADMIN''=ANY(m.roles::text[])))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "AccountingBankMatch" TO iris_app; GRANT DELETE ON "AccountingBankMatchLeg" TO iris_app; END IF;
END $$;
