CREATE TABLE "TimePayrollExport" (
 id text PRIMARY KEY,"practiceId" text NOT NULL REFERENCES "Practice"(id),"groupId" text NOT NULL,version integer NOT NULL CHECK(version>0),"supersedesId" text,"selectionKey" text NOT NULL CHECK("selectionKey" ~ '^[a-f0-9]{64}$'),
 "from" text NOT NULL,through text NOT NULL CHECK(through>="from"),timezone text NOT NULL,"employeeIds" text[] NOT NULL CHECK(cardinality("employeeIds") BETWEEN 1 AND 25),fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),snapshot jsonb NOT NULL,files jsonb NOT NULL,
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
 UNIQUE("practiceId",id),UNIQUE("practiceId","selectionKey",version),UNIQUE("practiceId","groupId",version),FOREIGN KEY("practiceId","supersedesId") REFERENCES "TimePayrollExport"("practiceId",id)
);
CREATE INDEX "TimePayrollExport_practiceId_createdAt_idx" ON "TimePayrollExport"("practiceId","createdAt");
CREATE TABLE "TimePayrollExportSheet"(
 id text PRIMARY KEY,"practiceId" text NOT NULL,"exportId" text NOT NULL,"userId" text NOT NULL REFERENCES "User"(id),"sheetId" text NOT NULL,"sheetVersion" integer NOT NULL,"approvalEventId" text NOT NULL REFERENCES "TimeSheetEvent"(id),fingerprint text NOT NULL,
 UNIQUE("practiceId","exportId","sheetId"),FOREIGN KEY("practiceId","exportId") REFERENCES "TimePayrollExport"("practiceId",id),FOREIGN KEY("practiceId","sheetId","sheetVersion") REFERENCES "TimeSheetEvent"("practiceId","sheetId",version)
);
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['TimePayrollExport','TimePayrollExportSheet'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY manager_exports ON %I USING("practiceId"=current_setting(''app.tenant_id'',true) AND is_timekeeping_manager("practiceId")) WITH CHECK("practiceId"=current_setting(''app.tenant_id'',true) AND is_timekeeping_manager("practiceId"))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK(NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 EXECUTE format('CREATE TRIGGER immutable_time_export BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION prevent_record_change()',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t);END IF;
END LOOP;END $$;
CREATE FUNCTION time_payroll_export_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE old "TimePayrollExport"; BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':pay-time'));
 IF NOT is_timekeeping_manager(NEW."practiceId") OR NEW."actorId"<>current_setting('app.timekeeping_manager_id',true) THEN RAISE EXCEPTION 'Current manager authority is required to capture payroll exports';END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=NEW.timezone) OR NEW.through::date-NEW."from"::date NOT BETWEEN 0 AND 30 OR NEW.through>=(clock_timestamp() AT TIME ZONE NEW.timezone)::date::text OR cardinality(NEW."employeeIds")<>(SELECT count(DISTINCT x) FROM unnest(NEW."employeeIds") x) THEN RAISE EXCEPTION 'Export requires unique employees and 1-31 elapsed clinic dates';END IF;
 SELECT * INTO old FROM "TimePayrollExport" WHERE "practiceId"=NEW."practiceId" AND "selectionKey"=NEW."selectionKey" ORDER BY version DESC LIMIT 1;
 IF old.id IS NULL THEN IF NEW.version<>1 OR NEW."groupId"<>NEW.id OR NEW."supersedesId" IS NOT NULL THEN RAISE EXCEPTION 'An export starts with its own first version';END IF;
 ELSIF NEW.version<>old.version+1 OR NEW."groupId"<>old."groupId" OR NEW."supersedesId" IS DISTINCT FROM old.id OR NEW."from"<>old."from" OR NEW.through<>old.through OR NEW.timezone<>old.timezone OR NEW."employeeIds"<>old."employeeIds" OR NEW.fingerprint=old.fingerprint THEN RAISE EXCEPTION 'Use the next changed export version with the same reviewed selection';END IF;
 IF EXISTS(SELECT 1 FROM "TimePayrollExport" x WHERE x."practiceId"=NEW."practiceId" AND x."groupId"<>NEW."groupId" AND x."employeeIds" && NEW."employeeIds" AND ((NEW."from"::date::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC')<(((x.through::date+1)::timestamp AT TIME ZONE x.timezone) AT TIME ZONE 'UTC') AND (((NEW.through::date+1)::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC')>((x."from"::date::timestamp AT TIME ZONE x.timezone) AT TIME ZONE 'UTC')) THEN RAISE EXCEPTION 'Employee dates already belong to another export batch; revise its original selection';END IF;
 IF NEW.snapshot->>'practiceId' IS DISTINCT FROM NEW."practiceId" OR NEW.snapshot->'employeeIds' IS DISTINCT FROM to_jsonb(NEW."employeeIds") OR NEW.snapshot->'window'->>'from' IS DISTINCT FROM NEW."from" OR NEW.snapshot->'window'->>'through' IS DISTINCT FROM NEW.through OR NEW.snapshot->'window'->>'timezone' IS DISTINCT FROM NEW.timezone OR jsonb_typeof(NEW.snapshot->'approvedSheets') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.snapshot->'approvedSheets')<1 OR NEW.snapshot->>'schemaVersion' IS DISTINCT FROM '1' OR NEW.snapshot->>'fingerprint' IS DISTINCT FROM NEW.fingerprint OR NEW.snapshot->>'ready' IS DISTINCT FROM 'true' OR jsonb_array_length(NEW.snapshot->'blockers')<>0 OR jsonb_typeof(NEW.files)<>'object' OR NOT(NEW.files ?& ARRAY['categories.csv','comparison.csv','evidence.json','manifest.json']) THEN RAISE EXCEPTION 'Export requires reconciled frozen evidence and complete artifact files';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER time_payroll_export_guard BEFORE INSERT ON "TimePayrollExport" FOR EACH ROW EXECUTE FUNCTION time_payroll_export_guard();
CREATE FUNCTION time_payroll_export_sources_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "TimeSheet";e "TimeSheetEvent";BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('time-clock:'||NEW."userId"));
 IF NOT EXISTS(SELECT 1 FROM "TimePayrollExport" p CROSS JOIN LATERAL jsonb_array_elements(p.snapshot->'approvedSheets') r WHERE p."practiceId"=NEW."practiceId" AND p.id=NEW."exportId" AND r->>'id'=NEW."sheetId" AND r->>'approvalEventId'=NEW."approvalEventId" AND r->>'userId'=NEW."userId" AND (r->>'version')::integer=NEW."sheetVersion" AND r->>'fingerprint'=NEW.fingerprint) THEN RAISE EXCEPTION 'Source links must already belong to immutable export evidence';END IF;
 SELECT * INTO s FROM "TimeSheet" WHERE "practiceId"=NEW."practiceId" AND id=NEW."sheetId";
 SELECT * INTO e FROM "TimeSheetEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."approvalEventId";
 IF s.id IS NULL OR s."userId"<>NEW."userId" OR s.state<>'APPROVED' OR s.version<>NEW."sheetVersion" OR s.fingerprint<>NEW.fingerprint OR e.id IS NULL OR e.kind<>'APPROVE' OR e."sheetId"<>s.id OR e.version<>s.version OR e.fingerprint<>s.fingerprint OR s.snapshot<>e.snapshot OR s.snapshot->>'schemaVersion'<>'3' OR s.snapshot->'overtime'->>'payrollReady' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Export sources must reference exact current classified approval events';END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_payroll_export_sources_guard BEFORE INSERT ON "TimePayrollExportSheet" FOR EACH ROW EXECUTE FUNCTION time_payroll_export_sources_guard();
CREATE FUNCTION time_payroll_export_complete() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE u text;s record;cursor_at timestamp;start_at timestamp;end_at timestamp;ss timestamp;se timestamp;r jsonb;BEGIN
 start_at:=((NEW."from"::date::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC');end_at:=(((NEW.through::date+1)::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC');
 IF (SELECT count(*) FROM "TimePayrollExportSheet" WHERE "practiceId"=NEW."practiceId" AND "exportId"=NEW.id)<>jsonb_array_length(NEW.snapshot->'approvedSheets') THEN RAISE EXCEPTION 'Export must retain every reviewed approval reference';END IF;
 FOR r IN SELECT * FROM jsonb_array_elements(NEW.snapshot->'approvedSheets') LOOP
 IF NOT EXISTS(SELECT 1 FROM "TimePayrollExportSheet" x WHERE x."practiceId"=NEW."practiceId" AND x."exportId"=NEW.id AND x."sheetId"=r->>'id' AND x."approvalEventId"=r->>'approvalEventId' AND x."userId"=r->>'userId' AND x."sheetVersion"=(r->>'version')::integer AND x.fingerprint=r->>'fingerprint') THEN RAISE EXCEPTION 'Export links must match the frozen approval evidence';END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM "TimePayrollExportSheet" x WHERE x."practiceId"=NEW."practiceId" AND x."exportId"=NEW.id AND NOT(x."userId"=ANY(NEW."employeeIds"))) THEN RAISE EXCEPTION 'Export employee selection is fixed';END IF;
 FOREACH u IN ARRAY NEW."employeeIds" LOOP cursor_at:=start_at;
 FOR s IN SELECT t.* FROM "TimePayrollExportSheet" x JOIN "TimeSheet" t ON t."practiceId"=x."practiceId" AND t.id=x."sheetId" WHERE x."practiceId"=NEW."practiceId" AND x."exportId"=NEW.id AND x."userId"=u ORDER BY t."from" LOOP
 ss:=((s."from"::date::timestamp AT TIME ZONE s.timezone) AT TIME ZONE 'UTC');se:=(((s.through::date+1)::timestamp AT TIME ZONE s.timezone) AT TIME ZONE 'UTC');
 IF ss<>cursor_at OR se>end_at THEN RAISE EXCEPTION 'Export needs complete nonoverlapping approved date coverage';END IF;cursor_at:=se;
 END LOOP;IF cursor_at<>end_at THEN RAISE EXCEPTION 'Export cannot omit unapproved employee dates';END IF;
 END LOOP;RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER time_payroll_export_complete AFTER INSERT ON "TimePayrollExport" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION time_payroll_export_complete();
