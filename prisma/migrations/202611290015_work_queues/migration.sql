CREATE TABLE "WorkTask" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"encounterId" TEXT,
 "visibility" TEXT NOT NULL CHECK("visibility" IN ('CLINICAL','OPERATIONS')),
 "title" TEXT NOT NULL,"note" TEXT NOT NULL DEFAULT '',"assigneeId" TEXT,"assigneeName" TEXT,
 "dueOn" TEXT NOT NULL,"priority" TEXT NOT NULL DEFAULT 'ROUTINE' CHECK("priority" IN ('ROUTINE','HIGH','URGENT')),
 "status" TEXT NOT NULL DEFAULT 'OPEN' CHECK("status" IN ('OPEN','IN_PROGRESS','COMPLETED','CANCELLED')),
 "version" INTEGER NOT NULL DEFAULT 1,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,
 UNIQUE("practiceId","id","patientId"),
 FOREIGN KEY("practiceId","patientId") REFERENCES "Patient"("practiceId","id"),
 FOREIGN KEY("practiceId","encounterId","patientId") REFERENCES "Encounter"("practiceId","id","patientId"),
 CHECK("visibility"='CLINICAL' OR "encounterId" IS NULL)
);
CREATE INDEX "WorkTask_practiceId_status_dueOn_idx" ON "WorkTask"("practiceId","status","dueOn");
CREATE INDEX "WorkTask_practiceId_assigneeId_status_idx" ON "WorkTask"("practiceId","assigneeId","status");
CREATE TABLE "WorkTaskEvent" (
 "id" TEXT PRIMARY KEY,"practiceId" TEXT NOT NULL,"patientId" TEXT NOT NULL,"taskId" TEXT NOT NULL,
 "operationKey" TEXT NOT NULL,"fingerprint" TEXT NOT NULL,"kind" TEXT NOT NULL,"snapshot" JSONB NOT NULL,
 "reason" TEXT NOT NULL,"actorId" TEXT NOT NULL,"actorName" TEXT NOT NULL,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE("practiceId","operationKey"),
 FOREIGN KEY("practiceId","taskId","patientId") REFERENCES "WorkTask"("practiceId","id","patientId")
);
CREATE INDEX "WorkTaskEvent_practiceId_taskId_createdAt_idx" ON "WorkTaskEvent"("practiceId","taskId","createdAt");
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['WorkTask','WorkTaskEvent'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId"=current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId"=current_setting(''app.tenant_id'',true))',t);
 EXECUTE format('CREATE POLICY portal_block ON %I AS RESTRICTIVE USING (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL) WITH CHECK (NULLIF(current_setting(''app.portal_patient_id'',true),'''') IS NULL)',t);
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN EXECUTE format('GRANT SELECT,INSERT ON %I TO iris_app',t); END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN GRANT UPDATE ON "WorkTask" TO iris_app; END IF;
END $$;
CREATE TRIGGER immutable_work_event BEFORE UPDATE OR DELETE ON "WorkTaskEvent" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE FUNCTION protect_work_task() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR NEW."version"<>OLD."version"+1 OR (to_jsonb(NEW)-ARRAY['title','note','assigneeId','assigneeName','dueOn','priority','status','version','updatedAt','actorId','actorName']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['title','note','assigneeId','assigneeName','dueOn','priority','status','version','updatedAt','actorId','actorName']) THEN RAISE EXCEPTION 'Task source is immutable; changes require a new version'; END IF; RETURN NEW; END $$;
CREATE TRIGGER protect_work_task BEFORE UPDATE OR DELETE ON "WorkTask" FOR EACH ROW EXECUTE FUNCTION protect_work_task();
