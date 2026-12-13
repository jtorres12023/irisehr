-- UTC instant contracts; preserve every original row and timestamp value.
CREATE TABLE "EventTimestampPolicy" (
 "sourceTable" text NOT NULL,"sourceColumn" text NOT NULL,"classification" text NOT NULL,
 "effectiveAt" timestamp(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
 PRIMARY KEY("sourceTable","sourceColumn")
);
CREATE TABLE "TimestampEvidence" (
 id text PRIMARY KEY,"practiceId" text,"sourceTable" text NOT NULL,"sourceColumn" text NOT NULL,"sourceRecordId" text NOT NULL,
 "sourceHash" text NOT NULL CHECK("sourceHash" ~ '^[a-f0-9]{64}$'),"sourceVersion" text,
 "originalValue" text NOT NULL,kind text NOT NULL CHECK(kind IN ('UNVERIFIED','UTC_CONTRACT','INVESTIGATED')),
 "basisZone" text,"interpretedAt" timestamp(3),version integer NOT NULL CHECK(version>0),"supersedesId" text REFERENCES "TimestampEvidence"(id),
 reason text NOT NULL CHECK(length(reason)>2),evidence text NOT NULL,"recordedBy" text NOT NULL,
 "createdAt" timestamp(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
 UNIQUE("sourceTable","sourceColumn","sourceRecordId",version),
 FOREIGN KEY("sourceTable","sourceColumn") REFERENCES "EventTimestampPolicy"("sourceTable","sourceColumn"),
 CHECK((kind='UNVERIFIED' AND "interpretedAt" IS NULL AND "basisZone" IS NULL) OR (kind<>'UNVERIFIED' AND "interpretedAt" IS NOT NULL AND "basisZone" IS NOT NULL))
);
CREATE INDEX timestamp_evidence_tenant ON "TimestampEvidence"("practiceId","sourceTable","sourceColumn","sourceRecordId",version DESC);
CREATE TRIGGER immutable_timestamp_evidence BEFORE UPDATE OR DELETE ON "TimestampEvidence" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
CREATE TRIGGER immutable_timestamp_policy BEFORE UPDATE OR DELETE ON "EventTimestampPolicy" FOR EACH ROW EXECUTE FUNCTION prevent_record_change();
ALTER TABLE "TimestampEvidence" ENABLE ROW LEVEL SECURITY;ALTER TABLE "TimestampEvidence" FORCE ROW LEVEL SECURITY;
CREATE POLICY timestamp_tenant_read ON "TimestampEvidence" FOR SELECT USING ("practiceId"=current_setting('app.tenant_id',true));
CREATE POLICY timestamp_no_portal ON "TimestampEvidence" AS RESTRICTIVE USING(NULLIF(current_setting('app.portal_patient_id',true),'') IS NULL);

-- Explicitly reviewed inventory. Dates and user-entered clinic wall-time fields are excluded.
INSERT INTO "EventTimestampPolicy"("sourceTable","sourceColumn",classification) VALUES
('AccountingAccount','createdAt','Record/event creation instant'),
('AccountingBankMatch','createdAt','Record/event creation instant'),
('AccountingJournal','createdAt','Record/event creation instant'),
('AccountingMapping','createdAt','Record/event creation instant'),
('AccountingOperation','createdAt','Record/event creation instant'),
('AccountingPeriod','createdAt','Record/event creation instant'),
('AccountingPeriodEvent','createdAt','Record/event creation instant'),
('AccountingReconciliation','createdAt','Record/event creation instant'),
('AccountingStatement','createdAt','Record/event creation instant'),
('Addendum','createdAt','Record/event creation instant'),
('AppointmentNotice','consentAt','Permission attestation instant'),
('AppointmentNotice','createdAt','Record/event creation instant'),
('AppointmentRevision','createdAt','Record/event creation instant'),
('AuditEvent','createdAt','Record/event creation instant'),
('BillingAllocation','createdAt','Record/event creation instant'),
('BillingCatalogRevision','createdAt','Record/event creation instant'),
('BillingEntry','createdAt','Record/event creation instant'),
('BillingFeeRate','createdAt','Record/event creation instant'),
('BillingFeeSchedule','createdAt','Record/event creation instant'),
('BillingInvoice','createdAt','Record/event creation instant'),
('BillingInvoiceEvent','createdAt','Record/event creation instant'),
('BillingOperation','createdAt','Record/event creation instant'),
('BillingService','createdAt','Record/event creation instant'),
('BillingStatement','createdAt','Record/event creation instant'),
('BillingStatementEvent','createdAt','Record/event creation instant'),
('Claim','createdAt','Record/event creation instant'),
('ClaimEvent','createdAt','Record/event creation instant'),
('ClaimResponse','createdAt','Record/event creation instant'),
('ClaimSubmission','createdAt','Record/event creation instant'),
('ClosureEvent','createdAt','Record/event creation instant'),
('CollectionEvent','createdAt','Record/event creation instant'),
('CollectionTask','createdAt','Record/event creation instant'),
('CollectionTask','termsEffectiveAt','Collection terms change instant'),
('CollectionsRequest','createdAt','Record/event creation instant'),
('ConnectorCredential','createdAt','Record/event creation instant'),
('CoverageAssignment','createdAt','Record/event creation instant'),
('CoverageBreak','createdAt','Record/event creation instant'),
('CoverageTarget','createdAt','Record/event creation instant'),
('CoverageTeam','createdAt','Record/event creation instant'),
('DeviceConnection','createdAt','Record/event creation instant'),
('Document','createdAt','Record/event creation instant'),
('EligibilityRequest','createdAt','Record/event creation instant'),
('EligibilityResult','createdAt','Record/event creation instant'),
('EligibilityReview','createdAt','Record/event creation instant'),
('Encounter','createdAt','Record/event creation instant'),
('ExamPhraseUse','createdAt','Record/event creation instant'),
('ExamQuickPhrase','createdAt','Record/event creation instant'),
('InstrumentImport','receivedAt','Instrument receipt instant'),
('InsuranceEvidence','createdAt','Record/event creation instant'),
('InsurancePolicy','createdAt','Record/event creation instant'),
('InsuranceRevision','createdAt','Record/event creation instant'),
('InventoryCostBasis','createdAt','Record/event creation instant'),
('InventoryCostPolicy','createdAt','Record/event creation instant'),
('InventoryCountCommit','createdAt','Record/event creation instant'),
('InventoryCountPreview','createdAt','Record/event creation instant'),
('InventoryEvent','createdAt','Record/event creation instant'),
('InventoryItem','createdAt','Record/event creation instant'),
('InventoryLot','createdAt','Record/event creation instant'),
('InventoryLotMovement','createdAt','Record/event creation instant'),
('InventoryMovement','createdAt','Record/event creation instant'),
('InventoryOperation','createdAt','Record/event creation instant'),
('InventoryOrder','createdAt','Record/event creation instant'),
('InventoryOrderLine','createdAt','Record/event creation instant'),
('InventoryReceipt','createdAt','Record/event creation instant'),
('InventoryReceiptLine','createdAt','Record/event creation instant'),
('InventoryStock','createdAt','Record/event creation instant'),
('InventorySupplier','createdAt','Record/event creation instant'),
('InventoryValuationCapture','createdAt','Record/event creation instant'),
('Job','createdAt','Record/event creation instant'),
('Patient','createdAt','Record/event creation instant'),
('PatientDetailsRevision','createdAt','Record/event creation instant'),
('PatientHistoryRevision','createdAt','Record/event creation instant'),
('PortalAccess','createdAt','Record/event creation instant'),
('PortalEvent','createdAt','Record/event creation instant'),
('PortalInvite','createdAt','Record/event creation instant'),
('PortalMessage','createdAt','Record/event creation instant'),
('PortalPaymentEvent','createdAt','Record/event creation instant'),
('PortalPaymentIntent','createdAt','Record/event creation instant'),
('PortalRequest','createdAt','Record/event creation instant'),
('PortalSession','createdAt','Record/event creation instant'),
('PortalThread','createdAt','Record/event creation instant'),
('Prescription','issuedAt','Prescription issuance instant'),
('PrescriptionRelease','releasedAt','Prescription release instant'),
('PurchasingEvent','createdAt','Record/event creation instant'),
('ReadinessEvent','createdAt','Record/event creation instant'),
('RefractionRecord','recordedAt','Refraction recording instant'),
('Remittance','createdAt','Record/event creation instant'),
('RemittanceEvent','createdAt','Record/event creation instant'),
('RemittancePosting','createdAt','Record/event creation instant'),
('RemittanceRequest','createdAt','Record/event creation instant'),
('ReportRun','createdAt','Record/event creation instant'),
('RosterPublication','createdAt','Record/event creation instant'),
('ScheduleBlock','createdAt','Record/event creation instant'),
('Session','createdAt','Record/event creation instant'),
('ShiftTemplate','createdAt','Record/event creation instant'),
('StaffAvailability','createdAt','Record/event creation instant'),
('StaffFunction','createdAt','Record/event creation instant'),
('StaffLeave','createdAt','Record/event creation instant'),
('StaffProfile','createdAt','Record/event creation instant'),
('StaffRoster','createdAt','Record/event creation instant'),
('StaffingEvent','createdAt','Record/event creation instant'),
('StatementDelivery','createdAt','Record/event creation instant'),
('VisitClosure','createdAt','Record/event creation instant'),
('VisitReadiness','createdAt','Record/event creation instant'),
('WorkTask','createdAt','Record/event creation instant'),
('WorkTaskEvent','createdAt','Record/event creation instant');

-- Bind each proof to an exact source snapshot; app runtime cannot append interpretations.
CREATE FUNCTION validate_timestamp_evidence() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source jsonb; prior public."TimestampEvidence"%ROWTYPE; candidate timestamp; matches integer;
BEGIN
 IF NOT EXISTS(SELECT FROM public."EventTimestampPolicy" WHERE "sourceTable"=NEW."sourceTable" AND "sourceColumn"=NEW."sourceColumn") THEN RAISE EXCEPTION 'Timestamp source is not allowlisted';END IF;
 EXECUTE format('SELECT to_jsonb(s) FROM public.%I s WHERE id=$1',NEW."sourceTable") INTO source USING NEW."sourceRecordId";
 IF source IS NULL OR NEW."practiceId" IS DISTINCT FROM (source->>'practiceId') OR NEW."sourceHash"<>encode(sha256(convert_to(source::text,'UTF8')),'hex') OR NEW."originalValue" IS DISTINCT FROM to_char((source->>NEW."sourceColumn")::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS') OR NEW."sourceVersion" IS DISTINCT FROM (source->>'version') THEN RAISE EXCEPTION 'Timestamp source no longer matches its evidence';END IF;
 IF NEW.kind='INVESTIGATED' THEN PERFORM pg_advisory_xact_lock(hashtext(NEW."sourceTable"||':'||NEW."sourceColumn"||':'||NEW."sourceRecordId"));END IF;
 SELECT * INTO prior FROM public."TimestampEvidence" WHERE "sourceTable"=NEW."sourceTable" AND "sourceColumn"=NEW."sourceColumn" AND "sourceRecordId"=NEW."sourceRecordId" ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(prior.version,0)+1 OR NEW."supersedesId" IS DISTINCT FROM prior.id THEN RAISE EXCEPTION 'Timestamp evidence chain changed';END IF;
 IF NEW.kind='UNVERIFIED' AND NEW.version<>1 THEN RAISE EXCEPTION 'Legacy baseline must be first';END IF;
 IF NEW.kind='UTC_CONTRACT' AND (NEW.version<>1 OR NEW."basisZone"<>'UTC' OR NEW."interpretedAt"<>NEW."originalValue"::timestamp) THEN RAISE EXCEPTION 'Invalid UTC contract proof';END IF;
 IF NEW.kind='INVESTIGATED' THEN
  IF NEW."sourceTable"<>'AppointmentRevision' OR NEW."sourceColumn"<>'createdAt' OR prior.id IS NULL OR length(NEW.evidence)<20 THEN RAISE EXCEPTION 'Investigated interpretation needs an appointment source and evidence';END IF;
  IF NOT EXISTS(SELECT FROM pg_timezone_names WHERE name=NEW."basisZone") THEN RAISE EXCEPTION 'Unknown timestamp basis';END IF;
  candidate:=(NEW."originalValue"::timestamp AT TIME ZONE NEW."basisZone") AT TIME ZONE 'UTC';
  IF candidate<>NEW."interpretedAt" OR ((candidate AT TIME ZONE 'UTC') AT TIME ZONE NEW."basisZone")<>NEW."originalValue"::timestamp THEN RAISE EXCEPTION 'Timestamp interpretation does not match source basis';END IF;
  SELECT count(*) INTO matches FROM generate_series((candidate AT TIME ZONE 'UTC')-interval '3 hours',(candidate AT TIME ZONE 'UTC')+interval '3 hours',interval '15 minutes') t WHERE t AT TIME ZONE NEW."basisZone"=NEW."originalValue"::timestamp;
  IF matches<>1 THEN RAISE EXCEPTION 'Ambiguous or nonexistent legacy timestamp cannot be inferred';END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER timestamp_evidence_source BEFORE INSERT ON "TimestampEvidence" FOR EACH ROW EXECUTE FUNCTION validate_timestamp_evidence();

CREATE FUNCTION record_utc_timestamp_contract() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE source jsonb; field text;
BEGIN
 EXECUTE format('SELECT to_jsonb(s) FROM public.%I s WHERE id=$1',TG_TABLE_NAME) INTO source USING NEW.id;
 FOREACH field IN ARRAY string_to_array(TG_ARGV[0],',') LOOP
  IF source->>field IS NOT NULL THEN
   INSERT INTO public."TimestampEvidence"(id,"practiceId","sourceTable","sourceColumn","sourceRecordId","sourceHash","sourceVersion","originalValue",kind,"basisZone","interpretedAt",version,reason,evidence,"recordedBy") VALUES
   (gen_random_uuid()::text,source->>'practiceId',TG_TABLE_NAME,field,NEW.id,encode(sha256(convert_to(source::text,'UTF8')),'hex'),source->>'version',to_char((source->>field)::timestamp,'YYYY-MM-DD"T"HH24:MI:SS.MS'),'UTC_CONTRACT','UTC',(source->>field)::timestamp,1,'UTC instant storage contract','Forward UTC contract; explicit instant inputs retain their supplied value. This is storage provenance, not clinical review.','Database UTC contract');
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION record_utc_timestamp_contract() FROM PUBLIC;

DO $$ DECLARE p record; t record; BEGIN
 FOR p IN SELECT * FROM "EventTimestampPolicy" LOOP
  IF NOT EXISTS(SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name=p."sourceTable" AND column_name=p."sourceColumn" AND data_type='timestamp without time zone' AND column_default='CURRENT_TIMESTAMP') THEN RAISE EXCEPTION 'Reviewed timestamp default drift: %.%',p."sourceTable",p."sourceColumn";END IF;
  -- A baseline records uncertainty rather than pretending old session settings are known.
  EXECUTE format('INSERT INTO "TimestampEvidence"(id,"practiceId","sourceTable","sourceColumn","sourceRecordId","sourceHash","sourceVersion","originalValue",kind,version,reason,evidence,"recordedBy") SELECT gen_random_uuid()::text,to_jsonb(s)->>''practiceId'',%L,%L,id,encode(sha256(convert_to(to_jsonb(s)::text,''UTF8'')),''hex''),to_jsonb(s)->>''version'',to_char(%I,''YYYY-MM-DD"T"HH24:MI:SS.MS''),''UNVERIFIED'',1,''Legacy time basis not verified'',''Original timestamp and source snapshot preserved before explicit UTC defaults; no offset inferred.'',''UTC migration inventory'' FROM public.%I s WHERE %I IS NOT NULL',p."sourceTable",p."sourceColumn",p."sourceColumn",p."sourceTable",p."sourceColumn");
  EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE ''UTC'')',p."sourceTable",p."sourceColumn");
 END LOOP;
 FOR t IN SELECT "sourceTable",string_agg("sourceColumn",',' ORDER BY "sourceColumn") AS fields FROM "EventTimestampPolicy" GROUP BY "sourceTable" LOOP
  EXECUTE format('CREATE TRIGGER record_timestamp_contract AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION record_utc_timestamp_contract(%L)',t."sourceTable",t.fields);
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='iris_app') THEN
  GRANT SELECT ON "TimestampEvidence","EventTimestampPolicy" TO iris_app;
  REVOKE INSERT,UPDATE,DELETE ON "TimestampEvidence","EventTimestampPolicy" FROM iris_app;
 END IF;
END $$;
