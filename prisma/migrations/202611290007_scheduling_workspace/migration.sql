ALTER TABLE "Appointment" ADD COLUMN "confirmedAt" TIMESTAMP(3);
CREATE TABLE "ScheduleHours" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "providerId" TEXT NOT NULL, "locationId" TEXT NOT NULL,
 "windows" JSONB NOT NULL, "version" INTEGER NOT NULL DEFAULT 1, "updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE("practiceId","providerId","locationId"),
 FOREIGN KEY ("providerId","practiceId") REFERENCES "Membership"("userId","practiceId"),
 FOREIGN KEY ("practiceId","locationId") REFERENCES "Location"("practiceId","id")
);
CREATE TABLE "ScheduleBlock" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "providerId" TEXT NOT NULL,
 "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL CHECK("endsAt">"startsAt"),
 "label" TEXT NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("providerId","practiceId") REFERENCES "Membership"("userId","practiceId")
);
CREATE INDEX "ScheduleBlock_practiceId_providerId_startsAt_idx" ON "ScheduleBlock"("practiceId","providerId","startsAt");
CREATE TABLE "AppointmentNotice" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "appointmentId" TEXT NOT NULL,
 "channel" TEXT NOT NULL CHECK("channel" IN ('SMS','EMAIL')), "recipient" TEXT NOT NULL, "body" TEXT NOT NULL,
 "status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED' CHECK("status" IN ('NOT_CONFIGURED','SUPPRESSED')),
 "consentBy" TEXT NOT NULL, "consentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "templateVersion" INTEGER NOT NULL DEFAULT 1, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","appointmentId","channel"),
 FOREIGN KEY("practiceId","appointmentId") REFERENCES "Appointment"("practiceId","id")
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['ScheduleHours','ScheduleBlock','AppointmentNotice'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='iris_app') THEN
   EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO iris_app',t);
  END IF;
 END LOOP;
END $$;
CREATE FUNCTION protect_appointment_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR (to_jsonb(NEW)-'status') IS DISTINCT FROM (to_jsonb(OLD)-'status') THEN
 RAISE EXCEPTION 'Appointment notice content and consent evidence are immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_notice_content BEFORE UPDATE OR DELETE ON "AppointmentNotice" FOR EACH ROW EXECUTE FUNCTION protect_appointment_notice();
