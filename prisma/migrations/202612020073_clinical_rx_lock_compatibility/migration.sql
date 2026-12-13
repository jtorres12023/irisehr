-- Keep download/correction serialization while allowing FK key-share locks from
-- independent paper handoff audit links. This avoids reversing their existing Rx lock order.
CREATE OR REPLACE FUNCTION clinical_rx_patient_lock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 PERFORM 1 FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId" FOR NO KEY UPDATE;RETURN NEW;END $$;
