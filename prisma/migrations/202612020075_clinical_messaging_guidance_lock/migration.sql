-- Serialize policy adoption with the final patient-message guidance check.
CREATE OR REPLACE FUNCTION clinical_message_event_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ DECLARE c "ClinicalConversation";prev "ClinicalConversationEvent";pol "ClinicalMessagingPolicy";a "PortalAccess";pubkind text;publicstep integer;BEGIN
 PERFORM 1 FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId" FOR UPDATE;
 SELECT * INTO c FROM "ClinicalConversation" WHERE "practiceId"=NEW."practiceId" AND id=NEW."conversationId";
 SELECT * INTO prev FROM "ClinicalConversationEvent" WHERE "practiceId"=NEW."practiceId" AND "conversationId"=NEW."conversationId" ORDER BY version DESC LIMIT 1;
 publicstep:=CASE WHEN NEW.kind IN ('NOTE','ROUTE') THEN 0 ELSE 1 END;
 IF c."patientId" IS DISTINCT FROM NEW."patientId" OR NEW.version<>COALESCE(prev.version,0)+1 OR NEW."publicVersion"<>COALESCE(prev."publicVersion",0)+publicstep OR (prev.id IS NULL AND NEW.kind<>'OPEN') OR (prev.id IS NOT NULL AND NEW.kind='OPEN') THEN RAISE EXCEPTION 'Conversation version changed';END IF;
 IF NEW.kind IN ('OPEN','MESSAGE') THEN
 PERFORM pg_advisory_xact_lock(hashtext(NEW."practiceId"||':clinical-message-policy'));
 IF NOT intake_portal_allowed(NEW."practiceId",NEW."patientId") OR NEW."accessId" IS DISTINCT FROM current_setting('app.intake_access',true) OR NEW."actorId" IS DISTINCT FROM 'portal:'||NEW."accessId" OR NEW."actorName" IS DISTINCT FROM (SELECT "firstName"||' '||"lastName" FROM "Patient" WHERE "practiceId"=NEW."practiceId" AND id=NEW."patientId") THEN RAISE EXCEPTION 'Current adult owner required';END IF;
 SELECT * INTO a FROM "PortalAccess" WHERE id=NEW."accessId";SELECT * INTO pol FROM "ClinicalMessagingPolicy" WHERE "practiceId"=NEW."practiceId" ORDER BY version DESC LIMIT 1;
 IF NEW."accessVersion" IS DISTINCT FROM a.version OR pol.id IS NULL OR NOT pol.enabled OR NEW."policyId" IS DISTINCT FROM pol.id OR NEW."policySnapshot" IS DISTINCT FROM clinical_message_policy_snapshot(pol) OR NEW.status<>'NEEDS_REVIEW' THEN RAISE EXCEPTION 'Current messaging guidance required';END IF;
 IF NEW.kind='OPEN' THEN IF NEW."ownerId" IS NOT NULL OR NEW."dueOn" IS NOT NULL OR NEW.team<>'OPTOMETRISTS' THEN RAISE EXCEPTION 'New messages must enter clinical triage';END IF;
 ELSE IF NEW."ownerId" IS DISTINCT FROM prev."ownerId" OR NEW.team<>prev.team OR NEW."dueOn" IS DISTINCT FROM prev."dueOn" THEN RAISE EXCEPTION 'Patients cannot route messages';END IF;END IF;
 ELSE
 IF NOT clinical_message_staff(NEW."practiceId",CASE WHEN NEW.kind IN ('REPLY','RESOLVE') THEN 'reply' ELSE 'read' END) OR NEW."actorId"<>current_setting('app.clinical_message_actor',true) OR NEW."accessId" IS NOT NULL OR NEW."accessVersion" IS NOT NULL OR NEW."policyId" IS NOT NULL OR NEW."policySnapshot" IS NOT NULL THEN RAISE EXCEPTION 'Authorized clinical staff required';END IF;
 IF NEW.kind='ROUTE' THEN
 IF prev.status='RESOLVED' OR NEW.status<>prev.status OR (NEW."ownerId" IS NOT NULL AND NOT EXISTS(SELECT FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."practiceId"=NEW."practiceId" AND m."userId"=NEW."ownerId" AND m.active AND u.active AND CASE NEW.team WHEN 'OPTOMETRISTS' THEN 'OPTOMETRIST'=ANY(m.roles) ELSE m.roles && ARRAY['TECHNICIAN','OPTOMETRIST']::"Role"[] END)) THEN RAISE EXCEPTION 'Choose an active clinical owner matching the route';END IF;
 ELSE IF NEW."ownerId" IS DISTINCT FROM prev."ownerId" OR NEW.team<>prev.team OR NEW."dueOn" IS DISTINCT FROM prev."dueOn" THEN RAISE EXCEPTION 'Use explicit routing to change ownership';END IF;END IF;
 IF NEW.kind='NOTE' AND NEW.status<>prev.status THEN RAISE EXCEPTION 'Private notes cannot change conversation status';END IF;
 IF NEW.kind='REPLY' AND (prev.status='RESOLVED' OR NEW.status<>'WAITING_PATIENT') THEN RAISE EXCEPTION 'Reopen before replying';END IF;
 IF NEW.kind='REOPEN' AND (prev.status<>'RESOLVED' OR NEW.status<>'NEEDS_REVIEW') THEN RAISE EXCEPTION 'Only resolved conversations can reopen';END IF;
 IF NEW.kind='RESOLVE' THEN SELECT kind INTO pubkind FROM "ClinicalConversationEvent" WHERE "practiceId"=NEW."practiceId" AND "conversationId"=NEW."conversationId" AND kind IN ('OPEN','MESSAGE','REPLY') ORDER BY version DESC LIMIT 1;IF prev.status='RESOLVED' OR NEW.status<>'RESOLVED' OR pubkind<>'REPLY' THEN RAISE EXCEPTION 'Reply to the latest patient message before resolving';END IF;END IF;
 END IF;RETURN NEW;END $$;
