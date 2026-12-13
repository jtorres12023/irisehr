ALTER TABLE "CoverageBreak" ADD COLUMN "sourceStaffId" TEXT,ADD COLUMN "reliefStaffId" TEXT,
 ADD CONSTRAINT break_source_staff_fk FOREIGN KEY("practiceId","sourceStaffId") REFERENCES "StaffProfile"("practiceId","id"),
 ADD CONSTRAINT break_relief_staff_fk FOREIGN KEY("practiceId","reliefStaffId") REFERENCES "StaffProfile"("practiceId","id");
-- Legacy synthetic records keep unknown identity instead of inventing historical attribution.
CREATE FUNCTION protect_break_person() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF OLD."sourceStaffId" IS NOT NULL AND NEW."sourceStaffId" IS DISTINCT FROM OLD."sourceStaffId" THEN RAISE EXCEPTION 'Break person is immutable; cancel and create a replacement'; END IF;RETURN NEW;END $$;
CREATE TRIGGER protect_break_person BEFORE UPDATE ON "CoverageBreak" FOR EACH ROW EXECUTE FUNCTION protect_break_person();
