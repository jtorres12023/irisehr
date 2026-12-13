-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('PENDING', 'ERROR', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RefractionStage" AS ENUM ('OBJECTIVE', 'SUBJECTIVE', 'LENSOMETRY');

-- CreateTable
CREATE TABLE "DeviceConnection" (
    "id" TEXT NOT NULL,
    "practiceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "manufacturer" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'GENERIC',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastReceivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeviceConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectorCredential" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "practiceId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectorCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstrumentImport" (
    "id" TEXT NOT NULL,
    "practiceId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "adapter" TEXT NOT NULL,
    "rawPayload" TEXT NOT NULL,
    "normalized" JSONB,
    "sourceSnapshot" JSONB NOT NULL,
    "errors" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'PENDING',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedBy" TEXT NOT NULL,
    "reviewedAt" TIMESTAMP(3),
    "reviewedBy" TEXT,
    "reviewerName" TEXT,
    "reviewNote" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "InstrumentImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefractionRecord" (
    "id" TEXT NOT NULL,
    "practiceId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "importId" TEXT,
    "stage" "RefractionStage" NOT NULL,
    "measurements" JSONB NOT NULL,
    "source" JSONB NOT NULL,
    "measuredAt" TIMESTAMP(3),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedBy" TEXT NOT NULL,
    "reviewerName" TEXT NOT NULL,
    "reviewNote" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "RefractionRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeviceConnection_practiceId_id_key" ON "DeviceConnection"("practiceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ConnectorCredential_tokenHash_key" ON "ConnectorCredential"("tokenHash");

-- CreateIndex
CREATE INDEX "ConnectorCredential_practiceId_connectionId_idx" ON "ConnectorCredential"("practiceId", "connectionId");

-- CreateIndex
CREATE INDEX "InstrumentImport_practiceId_status_receivedAt_idx" ON "InstrumentImport"("practiceId", "status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "InstrumentImport_practiceId_id_key" ON "InstrumentImport"("practiceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "InstrumentImport_practiceId_connectionId_sourceMessageId_key" ON "InstrumentImport"("practiceId", "connectionId", "sourceMessageId");

-- CreateIndex
CREATE UNIQUE INDEX "RefractionRecord_importId_key" ON "RefractionRecord"("importId");

-- CreateIndex
CREATE INDEX "RefractionRecord_practiceId_patientId_encounterId_idx" ON "RefractionRecord"("practiceId", "patientId", "encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "RefractionRecord_practiceId_id_key" ON "RefractionRecord"("practiceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefractionRecord_practiceId_importId_key" ON "RefractionRecord"("practiceId", "importId");

-- CreateIndex
CREATE UNIQUE INDEX "Encounter_practiceId_id_patientId_key" ON "Encounter"("practiceId", "id", "patientId");

-- AddForeignKey
ALTER TABLE "ConnectorCredential" ADD CONSTRAINT "ConnectorCredential_practiceId_connectionId_fkey" FOREIGN KEY ("practiceId", "connectionId") REFERENCES "DeviceConnection"("practiceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstrumentImport" ADD CONSTRAINT "InstrumentImport_practiceId_connectionId_fkey" FOREIGN KEY ("practiceId", "connectionId") REFERENCES "DeviceConnection"("practiceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefractionRecord" ADD CONSTRAINT "RefractionRecord_practiceId_patientId_fkey" FOREIGN KEY ("practiceId", "patientId") REFERENCES "Patient"("practiceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefractionRecord" ADD CONSTRAINT "RefractionRecord_practiceId_encounterId_patientId_fkey" FOREIGN KEY ("practiceId", "encounterId", "patientId") REFERENCES "Encounter"("practiceId", "id", "patientId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefractionRecord" ADD CONSTRAINT "RefractionRecord_practiceId_importId_fkey" FOREIGN KEY ("practiceId", "importId") REFERENCES "InstrumentImport"("practiceId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['DeviceConnection','InstrumentImport','RefractionRecord'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY practice_isolation ON %I USING ("practiceId" = current_setting(''app.tenant_id'', true)) WITH CHECK ("practiceId" = current_setting(''app.tenant_id'', true))', table_name);
  END LOOP;
END $$;

CREATE FUNCTION protect_import_payload() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Instrument imports cannot be deleted'; END IF;
  IF OLD.status <> 'PENDING' OR NEW.status NOT IN ('ACCEPTED', 'REJECTED') OR NEW."reviewedAt" IS NULL OR NEW."reviewedBy" IS NULL OR NEW."reviewerName" IS NULL THEN
    RAISE EXCEPTION 'Only a pending import can receive one attributed decision';
  END IF;
  IF (to_jsonb(OLD) - ARRAY['status','reviewedAt','reviewedBy','reviewerName','reviewNote']) IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['status','reviewedAt','reviewedBy','reviewerName','reviewNote']) THEN
    RAISE EXCEPTION 'Original instrument payload and provenance are immutable';
  END IF;
  IF NEW.status = 'ACCEPTED' AND NOT EXISTS (SELECT 1 FROM "RefractionRecord" WHERE "practiceId"=NEW."practiceId" AND "importId"=NEW.id) THEN
    RAISE EXCEPTION 'Acceptance requires a linked refraction record';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_instrument_payload BEFORE UPDATE OR DELETE ON "InstrumentImport" FOR EACH ROW EXECUTE FUNCTION protect_import_payload();

CREATE FUNCTION protect_refraction_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE encounter_status text;
BEGIN
  SELECT status::text INTO encounter_status FROM "Encounter" WHERE id=NEW."encounterId" AND "practiceId"=NEW."practiceId" AND "patientId"=NEW."patientId" FOR UPDATE;
  IF encounter_status IS DISTINCT FROM 'DRAFT' THEN RAISE EXCEPTION 'Refractions can only be added to a matching draft encounter'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER refraction_draft_only BEFORE INSERT ON "RefractionRecord" FOR EACH ROW EXECUTE FUNCTION protect_refraction_insert();
CREATE TRIGGER immutable_refraction BEFORE UPDATE OR DELETE ON "RefractionRecord" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();

DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='iris_app') THEN
    GRANT SELECT, INSERT, UPDATE ON "DeviceConnection", "ConnectorCredential", "InstrumentImport" TO iris_app;
    GRANT SELECT, INSERT ON "RefractionRecord" TO iris_app;
    REVOKE DELETE ON "DeviceConnection", "ConnectorCredential", "InstrumentImport", "RefractionRecord" FROM iris_app;
    REVOKE UPDATE ON "RefractionRecord" FROM iris_app;
  END IF;
END $$;
