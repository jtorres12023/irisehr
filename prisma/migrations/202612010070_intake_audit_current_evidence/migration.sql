-- Retain the restrictive portal policy on AuditEvent. Only an owned, validated submission
-- can generate this fixed-shape audit record and its existing patient Activity link.
CREATE FUNCTION intake_submission_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF NOT intake_portal_allowed(NEW."practiceId",NEW."patientId") THEN RAISE EXCEPTION 'A submission audit requires its active adult portal owner';END IF;
 INSERT INTO "AuditEvent"(id,"practiceId","actorId","actorName",action,"entityType","entityId",detail) VALUES(md5(random()::text||clock_timestamp()::text||NEW.id),NEW."practiceId",'portal:'||NEW."accessId",NEW."actorName",'PATIENT_INTAKE_SUBMITTED','Patient',NEW."patientId",jsonb_build_object('submissionId',NEW.id,'kind',NEW.kind));
 RETURN NEW;END $$;
CREATE TRIGGER intake_submission_audit AFTER INSERT ON "PatientIntakeSubmission" FOR EACH ROW EXECUTE FUNCTION intake_submission_audit();
CREATE FUNCTION intake_current_value(p "Patient",f text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT CASE
 WHEN f='visitReason' THEN 'null'::jsonb WHEN f='phone' THEN to_jsonb(p.phone) WHEN f='email' THEN to_jsonb(p.email)
 WHEN p.history->'sections' ? f THEN p.history->'sections'->f
 WHEN f='allergies' THEN jsonb_build_object('status','NOT_REVIEWED','notes',p.allergies,'entries','[]'::jsonb)
 WHEN f='medications' THEN jsonb_build_object('text',p.medications)
 WHEN f='medicalHistory' THEN jsonb_build_object('text',p."medicalHistory")
 WHEN f='ocularHistory' THEN jsonb_build_object('text',p."ocularHistory")
 WHEN f IN ('familyHistory','eyeEvents') THEN jsonb_build_object('status','NOT_REVIEWED','notes','','entries','[]'::jsonb) ELSE NULL END $$;
CREATE FUNCTION intake_review_current_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE s "PatientIntakeSubmission";p "Patient";h "PatientHistoryRevision";d "PatientDetailsRevision";BEGIN
 SELECT * INTO s FROM "PatientIntakeSubmission" WHERE "practiceId"=NEW."practiceId" AND id=NEW."submissionId";
 SELECT * INTO p FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId";
 IF NEW.decision<>'ACCEPT' THEN
 IF NEW.current->>'version' IS DISTINCT FROM (CASE WHEN s.kind='CONTACT' THEN p."demographicsVersion" ELSE p."historyVersion" END)::text OR NEW.current->'before' IS DISTINCT FROM intake_current_value(p,NEW.field) THEN RAISE EXCEPTION 'Review must preserve the current chart version and actual field value';END IF;
 ELSE IF s.kind='CONTACT' THEN SELECT * INTO d FROM "PatientDetailsRevision" WHERE id=NEW."detailsRevisionId";
 IF d.id IS NULL OR d.version<>p."demographicsVersion" OR d."createdAt"<date_trunc('milliseconds',transaction_timestamp() AT TIME ZONE 'UTC') OR NEW.after IS DISTINCT FROM intake_current_value(p,NEW.field) THEN RAISE EXCEPTION 'Contact reconciliation requires its atomic current details revision';END IF;
 ELSE SELECT * INTO h FROM "PatientHistoryRevision" WHERE id=NEW."historyRevisionId";
 IF h.id IS NULL OR h.version<>p."historyVersion" OR h."createdAt"<date_trunc('milliseconds',transaction_timestamp() AT TIME ZONE 'UTC') OR NEW.after IS DISTINCT FROM intake_current_value(p,NEW.field) THEN RAISE EXCEPTION 'Clinical reconciliation requires its atomic current history revision';END IF;END IF;END IF;
 RETURN NEW;END $$;
CREATE TRIGGER intake_review_current_guard BEFORE INSERT ON "PatientIntakeReview" FOR EACH ROW EXECUTE FUNCTION intake_review_current_guard();
CREATE FUNCTION intake_submission_actor_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."actorName" IS DISTINCT FROM (SELECT "firstName"||' '||"lastName" FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId") THEN RAISE EXCEPTION 'Original submission attribution must match the verified patient';END IF;RETURN NEW;END $$;
CREATE TRIGGER intake_submission_actor_guard BEFORE INSERT ON "PatientIntakeSubmission" FOR EACH ROW EXECUTE FUNCTION intake_submission_actor_guard();
