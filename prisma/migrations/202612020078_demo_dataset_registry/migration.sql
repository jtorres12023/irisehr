-- Tooling metadata only. Runtime roles never gain access to cross-practice ownership records.
CREATE TABLE "DemoDataset"(id text PRIMARY KEY,"packId" text NOT NULL,"packVersion" text NOT NULL,"snapshotId" text NOT NULL,mode text NOT NULL CHECK(mode IN ('FROZEN','ROLLING')),"anchorOn" date NOT NULL,timezone text NOT NULL,"manifestFingerprint" text NOT NULL CHECK(length("manifestFingerprint")=64),"environmentFingerprint" text NOT NULL CHECK(length("environmentFingerprint")=64),manifest jsonb NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("packId","packVersion","snapshotId"));
CREATE TABLE "DemoOwnedRecord"(id text PRIMARY KEY,"datasetId" text NOT NULL REFERENCES "DemoDataset"(id),"tableName" text NOT NULL,"recordId" text NOT NULL,"recordKey" jsonb NOT NULL,"scenarioKey" text NOT NULL,"seedFingerprint" text NOT NULL CHECK(length("seedFingerprint")=64),"sourceReferences" jsonb NOT NULL,"createdAt" timestamp(3) NOT NULL DEFAULT(clock_timestamp() AT TIME ZONE 'UTC'),UNIQUE("tableName","recordId"));
CREATE INDEX "DemoOwnedRecord_datasetId_idx" ON "DemoOwnedRecord"("datasetId");
ALTER TABLE "DemoDataset" ENABLE ROW LEVEL SECURITY;ALTER TABLE "DemoDataset" FORCE ROW LEVEL SECURITY;
ALTER TABLE "DemoOwnedRecord" ENABLE ROW LEVEL SECURITY;ALTER TABLE "DemoOwnedRecord" FORCE ROW LEVEL SECURITY;
CREATE TRIGGER demo_dataset_immutable BEFORE UPDATE OR DELETE ON "DemoDataset" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER demo_owned_immutable BEFORE UPDATE OR DELETE ON "DemoOwnedRecord" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN REVOKE ALL ON "DemoDataset","DemoOwnedRecord" FROM iris_app;END IF;END $$;
