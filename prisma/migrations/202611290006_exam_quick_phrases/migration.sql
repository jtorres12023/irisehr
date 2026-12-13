CREATE TABLE "ExamQuickPhrase" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "authorId" TEXT NOT NULL,
 "label" TEXT NOT NULL, "target" TEXT NOT NULL, "text" TEXT NOT NULL, "version" INTEGER NOT NULL DEFAULT 1,
 "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ExamQuickPhrase_practiceId_id_key" ON "ExamQuickPhrase"("practiceId", "id");
CREATE INDEX "ExamQuickPhrase_practiceId_authorId_active_idx" ON "ExamQuickPhrase"("practiceId", "authorId", "active");
CREATE TABLE "ExamPhraseUse" (
 "id" TEXT PRIMARY KEY, "practiceId" TEXT NOT NULL, "encounterId" TEXT NOT NULL, "phraseId" TEXT NOT NULL,
 "target" TEXT NOT NULL, "kind" TEXT NOT NULL CHECK ("kind" IN ('INSERT', 'UNDO')), "undoOf" TEXT,
 "snapshot" JSONB NOT NULL, "actorId" TEXT NOT NULL, "actorName" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY ("practiceId", "encounterId") REFERENCES "Encounter" ("practiceId", "id"),
 FOREIGN KEY ("practiceId", "phraseId") REFERENCES "ExamQuickPhrase" ("practiceId", "id")
);
CREATE INDEX "ExamPhraseUse_practiceId_encounterId_createdAt_idx" ON "ExamPhraseUse"("practiceId", "encounterId", "createdAt");
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['ExamQuickPhrase', 'ExamPhraseUse'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId" = current_setting(''app.tenant_id'',true)) WITH CHECK ("practiceId" = current_setting(''app.tenant_id'',true))',t);
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='iris_app') THEN
   EXECUTE format('REVOKE ALL ON %I FROM iris_app',t);
   EXECUTE format('GRANT SELECT, INSERT ON %I TO iris_app',t);
  END IF;
 END LOOP;
END $$;
CREATE TRIGGER immutable_phrase_use BEFORE UPDATE OR DELETE ON "ExamPhraseUse" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_quick_phrase BEFORE UPDATE OR DELETE ON "ExamQuickPhrase" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_signed_phrase_use BEFORE INSERT ON "ExamPhraseUse" FOR EACH ROW EXECUTE FUNCTION prevent_signed_measurement_change();
