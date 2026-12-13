ALTER TABLE "PrescriptionDisposition" ADD CONSTRAINT "PrescriptionDisposition_prescription_fkey" FOREIGN KEY("practiceId","prescriptionId") REFERENCES "Prescription"("practiceId",id);
-- Durable retries are scoped to the actual clinician, including direct application-role writes.
CREATE POLICY rx_operation_actor ON "PrescriptionCorrectionOperation" AS RESTRICTIVE USING("actorId"=current_setting('app.rx_actor_id',true)) WITH CHECK("actorId"=current_setting('app.rx_actor_id',true));
