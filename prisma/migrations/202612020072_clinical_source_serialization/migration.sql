-- Serialize correction visibility with portal downloads/publication on the existing patient lock.
-- This runs before the existing prescription correction guard acquires its prescription locks.
CREATE FUNCTION clinical_rx_patient_lock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM 1 FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId" FOR UPDATE;RETURN NEW;END $$;
CREATE TRIGGER a_clinical_rx_patient_lock BEFORE INSERT ON "PrescriptionCorrection" FOR EACH ROW EXECUTE FUNCTION clinical_rx_patient_lock();
REVOKE ALL ON FUNCTION clinical_rx_patient_lock() FROM PUBLIC;
