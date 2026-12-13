CREATE OR REPLACE FUNCTION accounting_match_balanced() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE m "AccountingBankMatch"; b "AccountingStatementLine"; n integer; amount numeric; p text; mid text; BEGIN
 IF TG_TABLE_NAME='AccountingBankMatch' THEN p:=NEW."practiceId"; mid:=NEW.id;
 ELSIF TG_OP='DELETE' THEN p:=OLD."practiceId"; mid:=OLD."matchId";
 ELSE p:=NEW."practiceId"; mid:=NEW."matchId"; END IF;
 SELECT * INTO m FROM "AccountingBankMatch" WHERE id=mid AND "practiceId"=p;
 SELECT * INTO b FROM "AccountingStatementLine" WHERE id=m."lineId" AND "practiceId"=p;
 SELECT count(*),coalesce(sum(l."debitMinor"-l."creditMinor"),0) INTO n,amount FROM "AccountingBankMatchLeg" g JOIN "AccountingJournalLine" l ON l."practiceId"=g."practiceId" AND l.id=g."journalLineId" WHERE g."practiceId"=p AND g."matchId"=mid;
 IF (m.active AND (n=0 OR n>100 OR amount<>b."amountMinor")) OR (NOT m.active AND n<>0) THEN RAISE EXCEPTION 'Reviewed match must reconcile exact signed cents; inactive matches must release their lines'; END IF;
 IF m.active AND NOT EXISTS (
 SELECT 1 FROM "AccountingOperation" o WHERE o."practiceId"=p AND o.kind='STATEMENT_MATCHED' AND o.snapshot->>'matchId'=m.id AND o.snapshot->>'lineId'=m."lineId" AND (o.snapshot->'after'->>'version')::integer=m.version AND o."actorName"=m."actorName"
 AND jsonb_array_length(o.snapshot->'evidence'->'legs')=n
 AND NOT EXISTS(SELECT 1 FROM "AccountingBankMatchLeg" g WHERE g."practiceId"=p AND g."matchId"=m.id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(o.snapshot->'evidence'->'legs') l WHERE l->>'id'=g."journalLineId")))
 THEN RAISE EXCEPTION 'Match state must preserve every reviewed line in attributed history'; END IF;
 IF NOT m.active AND NOT EXISTS(SELECT 1 FROM "AccountingOperation" o WHERE o."practiceId"=p AND o.kind='STATEMENT_UNMATCHED' AND o.snapshot->>'matchId'=m.id AND o.snapshot->>'lineId'=m."lineId" AND (o.snapshot->'after'->>'version')::integer=m.version AND o."actorName"=m."actorName") THEN RAISE EXCEPTION 'Match release requires attributed correction history'; END IF;
 RETURN NULL;
END $$;
