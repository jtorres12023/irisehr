CREATE OR REPLACE FUNCTION time_sheet_review_evidence_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND NEW.state='SUBMITTED' THEN
 IF NEW."actorId"<>current_setting('app.time_clock_user_id',true) OR NEW.fingerprint !~ '^[a-f0-9]{64}$' OR NEW.snapshot->>'fingerprint' IS DISTINCT FROM NEW.fingerprint OR COALESCE(NEW.snapshot->>'schemaVersion','') NOT IN ('1','2') OR NEW.snapshot->>'practiceId' IS DISTINCT FROM NEW."practiceId" OR NEW.snapshot->>'userId' IS DISTINCT FROM NEW."userId" OR NEW.snapshot->'window'->>'from' IS DISTINCT FROM NEW."from" OR NEW.snapshot->'window'->>'through' IS DISTINCT FROM NEW.through OR jsonb_array_length(NEW.snapshot->'issues')<>0 THEN RAISE EXCEPTION 'Employee submission requires complete reviewed source evidence';END IF;
 END IF;
 IF TG_OP='UPDATE' AND NEW.state='APPROVED' AND (NEW.fingerprint<>OLD.fingerprint OR NEW.snapshot<>OLD.snapshot OR NEW.fingerprint='') THEN RAISE EXCEPTION 'Approval must retain the exact employee-submitted evidence';END IF;RETURN NEW;
END $$;
CREATE FUNCTION time_pay_effective_spans(p text,u text) RETURNS TABLE(source_key text,starts_at timestamp,ends_at timestamp,correction_id text,closed boolean) LANGUAGE sql STABLE AS $$
 WITH latest AS(SELECT c.* FROM "TimeCorrection" c WHERE c."practiceId"=p AND c."userId"=u AND EXISTS(SELECT 1 FROM "TimeCorrectionEvent" e WHERE e."practiceId"=p AND e."correctionId"=c.id AND e.kind='APPROVED') AND NOT EXISTS(SELECT 1 FROM "TimeCorrection" n JOIN "TimeCorrectionEvent" ne ON ne."practiceId"=p AND ne."correctionId"=n.id AND ne.kind='APPROVED' WHERE n."practiceId"=p AND n."supersedesId"=c.id))
 SELECT 'SESSION:'||s.id,COALESCE(c."startedAt",s."startedAt"),COALESCE(c."endedAt",s."endedAt",clock_timestamp() AT TIME ZONE 'UTC'),c.id,(c.id IS NOT NULL OR s."endedAt" IS NOT NULL) FROM "TimeClockSession" s LEFT JOIN latest c ON c."sessionId"=s.id WHERE s."practiceId"=p AND s."userId"=u
 UNION ALL SELECT c."sourceKey",c."startedAt",c."endedAt",c.id,true FROM latest c WHERE c."sessionId" IS NULL
$$;
CREATE FUNCTION time_pay_work_segments(p text,u text) RETURNS TABLE(source_key text,starts_at timestamp,ends_at timestamp) LANGUAGE plpgsql AS $$ DECLARE s record;c "TimeCorrection";b jsonb;cursor_at timestamp;bs timestamp;be timestamp;BEGIN
 FOR s IN SELECT * FROM time_pay_effective_spans(p,u) WHERE closed LOOP
 IF s.correction_id IS NULL THEN
 RETURN QUERY SELECT s.source_key,a.at,a.next_at FROM (SELECT x.kind,x."occurredAt" AS at,lead(x."occurredAt") OVER(ORDER BY x.sequence) AS next_at FROM "TimeClockPunch" x WHERE x."practiceId"=p AND x."userId"=u AND x."sessionId"=substring(s.source_key from 9)) a WHERE a.kind IN ('CLOCK_IN','BREAK_END') AND a.next_at IS NOT NULL;
 ELSE
 SELECT * INTO c FROM "TimeCorrection" WHERE "practiceId"=p AND id=s.correction_id;cursor_at:=c."startedAt";
 FOR b IN SELECT * FROM jsonb_array_elements(c.breaks) LOOP bs:=(b->>'startsAt')::timestamptz AT TIME ZONE 'UTC';be:=(b->>'endsAt')::timestamptz AT TIME ZONE 'UTC';IF bs>cursor_at THEN source_key:=s.source_key;starts_at:=cursor_at;ends_at:=bs;RETURN NEXT;END IF;cursor_at:=be;END LOOP;
 IF c."endedAt">cursor_at THEN source_key:=s.source_key;starts_at:=cursor_at;ends_at:=c."endedAt";RETURN NEXT;END IF;
 END IF;END LOOP;
END $$;
CREATE FUNCTION pay_event_work_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE e "TimePayEntry";covered numeric;l "StaffLeave";BEGIN
 IF NEW.kind<>'APPROVED' THEN RETURN NEW;END IF;
 SELECT * INTO e FROM "TimePayEntry" WHERE "practiceId"=NEW."practiceId" AND id=NEW."entryId";IF e.voided THEN RETURN NEW;END IF;
 IF e.code='HOLIDAY_WORK_PREMIUM' THEN SELECT COALESCE(sum(extract(epoch from (LEAST(s.ends_at,e."endedAt")-GREATEST(s.starts_at,e."startedAt")))),0) INTO covered FROM time_pay_work_segments(e."practiceId",e."userId") s WHERE s.source_key=e."workedSourceKey" AND s.starts_at<e."endedAt" AND s.ends_at>e."startedAt";IF covered<>e.minutes*60 THEN RAISE EXCEPTION 'Holiday premium must match actual worked time, excluding breaks';END IF;
 ELSIF EXISTS(SELECT 1 FROM time_pay_effective_spans(e."practiceId",e."userId") s WHERE s.starts_at<e."endedAt" AND s.ends_at>e."startedAt") THEN RAISE EXCEPTION 'Non-worked pay overlaps effective clock time';END IF;
 IF e."leaveId" IS NOT NULL THEN SELECT * INTO l FROM "StaffLeave" WHERE "practiceId"=e."practiceId" AND id=e."leaveId";IF l.id IS NULL OR l.status<>'APPROVED' OR l.version<>(e."configSnapshot"->'leave'->>'version')::integer OR l."startsAt">e."startedAt" OR l."endsAt"<e."endedAt" OR NOT EXISTS(SELECT 1 FROM "StaffProfile" sp WHERE sp."practiceId"=e."practiceId" AND sp.id=l."staffId" AND sp."userId"=e."userId") THEN RAISE EXCEPTION 'Linked leave must remain approved for this employee and interval';END IF;END IF;RETURN NEW;
END $$;
CREATE TRIGGER pay_event_work_guard BEFORE INSERT ON "TimePayEvent" FOR EACH ROW EXECUTE FUNCTION pay_event_work_guard();
CREATE FUNCTION time_pay_leave_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE e "TimePayEntry";BEGIN
 FOR e IN SELECT a.* FROM "TimePayEntry" a WHERE a."practiceId"=OLD."practiceId" AND a."leaveId"=OLD.id AND NOT a.voided AND EXISTS(SELECT 1 FROM "TimePayEvent" x WHERE x."practiceId"=a."practiceId" AND x."entryId"=a.id AND x.kind='APPROVED') AND NOT EXISTS(SELECT 1 FROM "TimePayEntry" n JOIN "TimePayEvent" ne ON ne."practiceId"=n."practiceId" AND ne."entryId"=n.id AND ne.kind='APPROVED' WHERE n."practiceId"=a."practiceId" AND n."supersedesId"=a.id) LOOP PERFORM time_sheet_open(e."practiceId",e."userId",e."startedAt",e."endedAt");END LOOP;RETURN NEW;
END $$;
CREATE TRIGGER time_pay_leave_guard BEFORE UPDATE ON "StaffLeave" FOR EACH ROW EXECUTE FUNCTION time_pay_leave_guard();
