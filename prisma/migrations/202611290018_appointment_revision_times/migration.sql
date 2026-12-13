-- Appointment columns store UTC instants in timestamp-without-time-zone fields.
-- Make that basis explicit in every new immutable revision snapshot.
CREATE FUNCTION appointment_revision_snapshot(value JSONB) RETURNS JSONB LANGUAGE SQL AS $$
 SELECT value || jsonb_build_object(
 'startsAt',to_char((value->>'startsAt')::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'endsAt',to_char((value->>'endsAt')::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'confirmedAt',CASE WHEN value->>'confirmedAt' IS NULL THEN NULL ELSE to_char((value->>'confirmedAt')::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END
 );
$$;
CREATE OR REPLACE FUNCTION record_appointment_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 INSERT INTO "AppointmentRevision"("id","practiceId","patientId","appointmentId","version","kind","before","after","reason","actorId","actorName","operationKey","fingerprint") VALUES
 (gen_random_uuid()::text,NEW."practiceId",NEW."patientId",NEW.id,NEW.version,
 COALESCE(NULLIF(current_setting('app.appointment_kind',true),''),TG_OP),CASE WHEN TG_OP='INSERT' THEN NULL ELSE appointment_revision_snapshot(to_jsonb(OLD)) END,appointment_revision_snapshot(to_jsonb(NEW)),
 COALESCE(NULLIF(current_setting('app.appointment_reason',true),''),'System appointment update'),COALESCE(NULLIF(current_setting('app.appointment_actor',true),''),'system'),COALESCE(NULLIF(current_setting('app.appointment_name',true),''),'System'),NULLIF(current_setting('app.appointment_key',true),''),NULLIF(current_setting('app.appointment_fingerprint',true),''));
 RETURN NEW;END $$;
