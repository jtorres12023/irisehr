-- Holiday recognition is part of the frozen weekly evidence, including dates outside a partial sheet.
CREATE FUNCTION time_holiday_week_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE u text;BEGIN
 FOR u IN SELECT DISTINCT "userId" FROM "TimeSheet" WHERE "practiceId"=NEW."practiceId" AND state='APPROVED' LOOP
 PERFORM time_sheet_open(NEW."practiceId",u,(NEW.day::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC',(((NEW.day::date+1)::timestamp AT TIME ZONE NEW.timezone) AT TIME ZONE 'UTC')-interval '1 millisecond');
 END LOOP;RETURN NEW;
END $$;
CREATE TRIGGER time_holiday_week_guard BEFORE INSERT ON "TimeHoliday" FOR EACH ROW EXECUTE FUNCTION time_holiday_week_guard();
CREATE FUNCTION time_sheet_pay_classification_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE w jsonb;p "TimePayPolicy";o jsonb;BEGIN
 IF NEW.state NOT IN ('SUBMITTED','APPROVED') OR NEW.snapshot->>'schemaVersion'<>'3' THEN RETURN NEW;END IF;
 o:=NEW.snapshot->'overtime';
 IF o->>'assigned'='true' THEN
 IF o->>'payrollReady' IS DISTINCT FROM 'true' OR jsonb_array_length(o->'issues')<>0 OR jsonb_array_length(o->'weeks') NOT BETWEEN 1 AND 8 OR (o->>'regularMs')::numeric+(o->>'overtimeMs')::numeric<>(NEW.snapshot->>'workMs')::numeric+(o->>'paidBreakMs')::numeric THEN RAISE EXCEPTION 'Assigned pay-hour rules require complete reconciled classification';END IF;
 FOR w IN SELECT * FROM jsonb_array_elements(o->'weeks') LOOP
 SELECT * INTO p FROM "TimePayPolicy" WHERE "practiceId"=NEW."practiceId" AND "userId"=NEW."userId" AND id=w->'policy'->>'id';
 IF p.id IS NULL OR NOT p."scopeConfirmed" OR p.eligibility NOT IN ('ELIGIBLE','EXEMPT') OR p."breakTreatment"='UNREVIEWED' OR (w->>'endsAt')::timestamptz>clock_timestamp() OR extract(epoch FROM ((w->>'endsAt')::timestamptz-(w->>'startsAt')::timestamptz))<>604800 THEN RAISE EXCEPTION 'Pay-hour evidence requires reviewed policy and elapsed fixed workweeks';END IF;
 END LOOP;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER time_sheet_pay_classification_guard BEFORE UPDATE ON "TimeSheet" FOR EACH ROW EXECUTE FUNCTION time_sheet_pay_classification_guard();
