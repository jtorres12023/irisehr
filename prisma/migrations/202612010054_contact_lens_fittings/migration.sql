CREATE TABLE "ContactLensEvent"(id text PRIMARY KEY,"practiceId" text NOT NULL,"patientId" text NOT NULL,"episodeId" text NOT NULL,version integer NOT NULL CHECK(version>0),kind text NOT NULL CHECK(kind IN ('OPEN','TRIAL','DISPENSE','FOLLOW_UP','STATUS','VOID_RECORD')),"encounterId" text NOT NULL,"encounterSnapshot" jsonb NOT NULL,payload jsonb NOT NULL,reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000),"actorId" text NOT NULL REFERENCES "User"(id),"actorName" text NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),"operationKey" text NOT NULL,fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),UNIQUE("practiceId",id),UNIQUE("practiceId","episodeId",version),UNIQUE("practiceId","actorId","operationKey"),FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId",id),FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId",id,"patientId"),FOREIGN KEY("practiceId","episodeId") REFERENCES "ContactLensEvent"("practiceId",id));
CREATE INDEX "ContactLensEvent_practiceId_patientId_createdAt_idx" ON "ContactLensEvent"("practiceId","patientId","createdAt");
ALTER TABLE "ContactLensEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactLensEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY fitting_read ON "ContactLensEvent" FOR SELECT USING("practiceId"=current_setting('app.tenant_id',true) AND rx_access("practiceId"));
CREATE POLICY fitting_insert ON "ContactLensEvent" FOR INSERT WITH CHECK("practiceId"=current_setting('app.tenant_id',true) AND "actorId"=current_setting('app.rx_actor_id',true) AND rx_access("practiceId",true,kind<>'DISPENSE'));
CREATE TRIGGER immutable_contact_lens_event BEFORE UPDATE OR DELETE ON "ContactLensEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT SELECT,INSERT ON "ContactLensEvent" TO iris_app;END IF;END $$;
CREATE FUNCTION fitting_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE prior "ContactLensEvent";root "ContactLensEvent";trial "ContactLensEvent";target "ContactLensEvent";exam "Encounter";status text;today date;BEGIN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':fitting:'||NEW."episodeId"));
 IF NOT rx_access(NEW."practiceId",true,NEW.kind<>'DISPENSE') OR NEW."actorId"<>current_setting('app.rx_actor_id',true) THEN RAISE EXCEPTION 'Active fitting authority required';END IF;
 SELECT * INTO exam FROM "Encounter" WHERE "practiceId"=NEW."practiceId" AND "patientId"=NEW."patientId" AND id=NEW."encounterId" FOR SHARE;
 IF exam.id IS NULL OR NEW."encounterSnapshot"->>'id' IS DISTINCT FROM exam.id OR (NEW."encounterSnapshot"->>'version')::integer IS DISTINCT FROM exam.version OR NEW."encounterSnapshot"->>'status' IS DISTINCT FROM exam.status THEN RAISE EXCEPTION 'Review the current linked encounter';END IF;
 SELECT * INTO prior FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" ORDER BY version DESC LIMIT 1;
 IF prior.id IS NULL THEN
 IF NEW.kind<>'OPEN' OR NEW.version<>1 OR NEW.id<>NEW."episodeId" OR length(COALESCE(NEW.payload->>'title','')) NOT BETWEEN 3 AND 160 THEN RAISE EXCEPTION 'Fitting must start with its first open event';END IF;RETURN NEW;END IF;
 SELECT * INTO root FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND id=NEW."episodeId";
 IF root."patientId"<>NEW."patientId" OR NEW.version<>prior.version+1 OR NEW.kind='OPEN' THEN RAISE EXCEPTION 'Fitting changed or patient mismatch';END IF;
 SELECT payload->>'state' INTO status FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='STATUS' ORDER BY version DESC LIMIT 1;
 status:=COALESCE(status,'OPEN');
 IF status='ENTERED_IN_ERROR' OR NEW.kind NOT IN ('STATUS','VOID_RECORD') AND status<>'OPEN' THEN RAISE EXCEPTION 'Fitting is not open';END IF;
 IF NEW.kind='STATUS' THEN
 IF COALESCE(NEW.payload->>'state','') NOT IN ('OPEN','PAUSED','CLOSED','ENTERED_IN_ERROR') OR NEW.payload->>'state'=status THEN RAISE EXCEPTION 'Choose a new fitting state';END IF;RETURN NEW;END IF;
 IF NEW.kind='VOID_RECORD' THEN
 SELECT * INTO target FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND id=NEW.payload->>'eventId';
 IF target.id IS NULL OR target.kind NOT IN ('DISPENSE','FOLLOW_UP') OR EXISTS(SELECT 1 FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='VOID_RECORD' AND payload->>'eventId'=target.id) THEN RAISE EXCEPTION 'Only an unvoided handoff or follow-up can be marked in error';END IF;RETURN NEW;END IF;
 SELECT * INTO trial FROM "ContactLensEvent" WHERE "practiceId"=NEW."practiceId" AND "episodeId"=NEW."episodeId" AND kind='TRIAL' AND payload->>'trialId'=NEW.payload->>'trialId' ORDER BY version DESC LIMIT 1;
 IF NEW.kind='TRIAL' THEN
 IF COALESCE(NEW.payload->>'trialId','')='' OR (NEW.payload->>'trialVersion')::integer IS DISTINCT FROM COALESCE((trial.payload->>'trialVersion')::integer,0)+1 OR COALESCE(NEW.payload->'fields'->>'eye','') NOT IN ('OD','OS') OR COALESCE(NEW.payload->'fields'->>'state','') NOT IN ('ACTIVE','DISCONTINUED') OR length(COALESCE(NEW.payload->'fields'->>'brand','')) NOT BETWEEN 2 AND 200 OR trial.id IS NOT NULL AND NEW.payload->'fields'->>'eye'<>trial.payload->'fields'->>'eye' THEN RAISE EXCEPTION 'Trial revision must preserve eye identity and next version';END IF;
 IF COALESCE(NEW.payload->'fields'->>'sphere','') !~ '^[+−-]?([0-9]+([.][0-9]+)?|[.][0-9]+)$' OR abs(replace(NEW.payload->'fields'->>'sphere','−','-')::numeric)>40 OR COALESCE(NEW.payload->'fields'->>'baseCurve','') !~ '^[0-9]+([.][0-9]+)?$' OR COALESCE(NEW.payload->'fields'->>'diameter','') !~ '^[0-9]+([.][0-9]+)?$' THEN RAISE EXCEPTION 'Trial requires valid sphere, base curve and diameter';END IF;
 IF (NEW.payload->'fields'->>'baseCurve')::numeric<=0 OR (NEW.payload->'fields'->>'baseCurve')::numeric>=30 OR (NEW.payload->'fields'->>'diameter')::numeric<=0 OR (NEW.payload->'fields'->>'diameter')::numeric>=30 THEN RAISE EXCEPTION 'Trial dimensions must be positive mm values';END IF;
 IF COALESCE(NEW.payload->'fields'->>'cylinder','')<>'' AND (NEW.payload->'fields'->>'cylinder' !~ '^[+−-]?([0-9]+([.][0-9]+)?|[.][0-9]+)$' OR abs(replace(NEW.payload->'fields'->>'cylinder','−','-')::numeric)>40) OR COALESCE(NEW.payload->'fields'->>'add','')<>'' AND (NEW.payload->'fields'->>'add' !~ '^[+−-]?([0-9]+([.][0-9]+)?|[.][0-9]+)$' OR abs(replace(NEW.payload->'fields'->>'add','−','-')::numeric)>40) THEN RAISE EXCEPTION 'Trial cylinder and add must be valid powers';END IF;
 IF COALESCE(NEW.payload->'fields'->>'axis','')<>'' AND (NEW.payload->'fields'->>'axis' !~ '^[0-9]{1,3}$' OR (NEW.payload->'fields'->>'axis')::integer NOT BETWEEN 1 AND 180) OR COALESCE(NEW.payload->'fields'->>'cylinder','')<>'' AND replace(NEW.payload->'fields'->>'cylinder','−','-')::numeric<>0 AND COALESCE(NEW.payload->'fields'->>'axis','')='' THEN RAISE EXCEPTION 'Trial requires a valid axis for nonzero cylinder';END IF;
 ELSE
 IF trial.id IS NULL OR trial.payload->'fields'->>'state'<>'ACTIVE' OR (NEW.payload->>'trialVersion')::integer IS DISTINCT FROM (trial.payload->>'trialVersion')::integer THEN RAISE EXCEPTION 'Review the current active trial version';END IF;
 SELECT (clock_timestamp() AT TIME ZONE timezone)::date INTO today FROM "Practice" WHERE id=NEW."practiceId";
 IF NEW.kind='DISPENSE' THEN
 IF COALESCE((NEW.payload->>'quantity')::integer,0) NOT BETWEEN 1 AND 365 OR COALESCE(NEW.payload->>'dispensedOn','')='' OR (NEW.payload->>'dispensedOn')::date>today OR length(COALESCE(NEW.payload->>'instructions','')) NOT BETWEEN 3 AND 2000 THEN RAISE EXCEPTION 'Trial handoff requires quantity, historical date and instructions';END IF;
 ELSE
 IF COALESCE(NEW.payload->>'seenOn','')='' OR (NEW.payload->>'seenOn')::date>today OR COALESCE(NEW.payload->>'comfort','') NOT IN ('GOOD','FAIR','POOR','NOT_ASSESSED') OR COALESCE(NEW.payload->>'outcome','') NOT IN ('CONTINUE','CHANGE_TRIAL','DISCONTINUE','REVIEW_NEEDED') OR length(COALESCE(NEW.payload->>'assessment','')) NOT BETWEEN 3 AND 3000 OR COALESCE(NEW.payload->>'nextFollowUpOn','')<>'' AND (NEW.payload->>'nextFollowUpOn')::date<(NEW.payload->>'seenOn')::date THEN RAISE EXCEPTION 'Follow-up requires reviewed assessment and consistent dates';END IF;
 END IF;
 END IF;RETURN NEW;
END $$;
CREATE TRIGGER fitting_event_guard BEFORE INSERT ON "ContactLensEvent" FOR EACH ROW EXECUTE FUNCTION fitting_event_guard();
