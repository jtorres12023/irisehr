CREATE FUNCTION patient_problem_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE e "Encounter";txt text;BEGIN
 IF NEW.version<>1 THEN RETURN NEW;END IF;
 IF NEW."sourceField"='MANUAL' THEN IF NEW."sourceSnapshot"<>'{}'::jsonb THEN RAISE EXCEPTION 'Manual problems cannot claim promoted encounter evidence';END IF;RETURN NEW;END IF;
 SELECT * INTO e FROM "Encounter" WHERE "practiceId"=NEW."practiceId" AND "patientId"=NEW."patientId" AND id=NEW."sourceEncounterId";
 txt:=CASE WHEN NEW."sourceField"='DIAGNOSIS' THEN e."signedSnapshot"->'encounter'->>'diagnosis' ELSE e."signedSnapshot"->'encounter'->'findings'->>'assessment' END;
 IF e.status<>'SIGNED' OR COALESCE(btrim(txt),'')='' OR NEW."sourceSnapshot"->>'text' IS DISTINCT FROM txt OR NEW."sourceSnapshot"->>'encounterId' IS DISTINCT FROM e.id OR NEW."sourceSnapshot"->>'field' IS DISTINCT FROM NEW."sourceField" OR (NEW."sourceSnapshot"->>'encounterVersion')::integer IS DISTINCT FROM e.version THEN RAISE EXCEPTION 'Promoted source must retain exact signed encounter text and version';END IF;RETURN NEW;
END $$;
CREATE TRIGGER patient_problem_source_guard BEFORE INSERT ON "PatientProblemRevision" FOR EACH ROW EXECUTE FUNCTION patient_problem_source_guard();
