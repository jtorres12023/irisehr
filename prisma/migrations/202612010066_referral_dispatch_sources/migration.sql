CREATE FUNCTION referral_packet_sources_current(p "ClinicalReferralPacket") RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT
 p.manifest->'patient'=(SELECT jsonb_build_object('id',x.id,'firstName',x."firstName",'lastName',x."lastName",'mrn',x.mrn,'dateOfBirth',to_char(x."dateOfBirth",'YYYY-MM-DD'),'demographicsVersion',x."demographicsVersion") FROM "Patient" x WHERE x."practiceId"=p."practiceId" AND x.id=p."patientId")
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.manifest->'documents') item WHERE NOT EXISTS(SELECT FROM "Document" d WHERE d."practiceId"=p."practiceId" AND d."patientId"=p."patientId" AND d.id=item->>'id' AND d.status='CLEAN' AND d.category='CLINICAL' AND d.name=item->>'name' AND d.sha256=item->>'sha256' AND d."mimeType"=item->>'mimeType' AND d.size::text=item->>'size'))
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.manifest->'encounters') item WHERE NOT EXISTS(SELECT FROM "Encounter" e WHERE e."practiceId"=p."practiceId" AND e."patientId"=p."patientId" AND e.id=item->>'id' AND e.status='SIGNED' AND e.version::text=item->>'version' AND encode(sha256(e."signedPdf"),'hex')=item->>'sha256')) $$;
CREATE FUNCTION referral_closed_current(p text,r text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$ DECLARE closed "ClinicalReferralEvent";ref "ClinicalReferral";rev "ClinicalOrderFollowEvent";ex "ClinicalOrderFollowEvent";contact "ClinicalOrderFollowEvent";task "WorkTask";evidence jsonb;BEGIN
 SELECT * INTO ref FROM "ClinicalReferral" WHERE "practiceId"=p AND id=r;
 SELECT * INTO closed FROM "ClinicalReferralEvent" WHERE "practiceId"=p AND "referralId"=r AND kind='CLOSED' AND version>COALESCE((SELECT max(version) FROM "ClinicalReferralEvent" WHERE "practiceId"=p AND "referralId"=r AND kind='REOPENED'),0) ORDER BY version DESC LIMIT 1;
 IF closed.id IS NULL THEN RETURN false;END IF;
 evidence:=clinical_order_review_evidence(p,ref."orderId");IF closed.source->'receiptEvidence'<>evidence THEN RETURN false;END IF;
 SELECT * INTO rev FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REVIEW' AND evidence=clinical_order_review_evidence(p,ref."orderId") AND version>COALESCE((SELECT max(version) FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REOPEN'),0) ORDER BY version DESC LIMIT 1;
 SELECT * INTO ex FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='EXCEPTION' AND evidence=clinical_order_review_evidence(p,ref."orderId") AND version>COALESCE((SELECT max(version) FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REOPEN'),0) ORDER BY version DESC LIMIT 1;
 IF closed.data->>'mode'='EXCEPTION' THEN RETURN ex.id IS NOT NULL AND ex.id=closed.data->>'exceptionId';END IF;
 IF rev.id IS NULL OR ex.id IS NOT NULL OR rev.id IS DISTINCT FROM closed.data->>'reviewId' OR rev.data->>'resultsComplete'<>'true' THEN RETURN false;END IF;
 IF rev.data->>'notification'='REQUIRED' THEN
 SELECT * INTO contact FROM "ClinicalOrderFollowEvent" c WHERE c."practiceId"=p AND c."orderId"=ref."orderId" AND c.kind='CONTACT' AND c.data->>'reviewId'=rev.id AND NOT EXISTS(SELECT FROM "ClinicalOrderFollowEvent" v WHERE v."practiceId"=p AND v."orderId"=ref."orderId" AND v.kind='VOID_CONTACT' AND v.data->>'contactId'=c.id) ORDER BY version DESC LIMIT 1;
 IF contact.id IS NULL OR contact.data->>'outcome'<>'REACHED' THEN RETURN false;END IF;END IF;
 IF COALESCE(rev.data->>'taskId','')<>'' THEN SELECT * INTO task FROM "WorkTask" WHERE "practiceId"=p AND id=rev.data->>'taskId';IF task.id IS NULL OR task.status<>'COMPLETED' THEN RETURN false;END IF;END IF;
 RETURN true;END $$;
CREATE FUNCTION referral_event_decisions() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE pk "ClinicalReferralPacket";BEGIN
 IF NEW.kind IN ('PACKET_PREPARED','DISPATCH_RECORDED','CLOSED') AND referral_closed_current(NEW."practiceId",NEW."referralId") THEN RAISE EXCEPTION 'Reopen closed referral tracking before another packet, dispatch or closure';END IF;
 IF NEW.kind='DISPATCH_RECORDED' THEN
 SELECT * INTO pk FROM "ClinicalReferralPacket" WHERE "practiceId"=NEW."practiceId" AND "referralId"=NEW."referralId" AND id=NEW.data->>'packetId';
 IF pk.id IS NULL OR NOT referral_packet_sources_current(pk) OR pk.id IS DISTINCT FROM (SELECT data->>'packetId' FROM "ClinicalReferralEvent" WHERE "practiceId"=NEW."practiceId" AND "referralId"=NEW."referralId" AND kind='PACKET_PREPARED' ORDER BY version DESC LIMIT 1) THEN RAISE EXCEPTION 'Dispatch requires the latest packet and current patient/document sources';END IF;END IF;
 RETURN NEW;END $$;
CREATE TRIGGER referral_event_decisions BEFORE INSERT ON "ClinicalReferralEvent" FOR EACH ROW EXECUTE FUNCTION referral_event_decisions();
CREATE FUNCTION referral_packet_limits() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF jsonb_typeof(NEW.manifest->'documents') IS DISTINCT FROM 'array' OR jsonb_typeof(NEW.manifest->'encounters') IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.manifest->'documents')>10 OR jsonb_array_length(NEW.manifest->'encounters')>5 OR NOT referral_packet_sources_current(NEW) THEN RAISE EXCEPTION 'Packet requires bounded, current clinical source selections';END IF;
 IF (SELECT count(*) FROM jsonb_array_elements(NEW.manifest->'documents'))<>(SELECT count(DISTINCT d->>'id') FROM jsonb_array_elements(NEW.manifest->'documents') d) OR (SELECT count(*) FROM jsonb_array_elements(NEW.manifest->'encounters'))<>(SELECT count(DISTINCT d->>'id') FROM jsonb_array_elements(NEW.manifest->'encounters') d) THEN RAISE EXCEPTION 'Packet selections must be unique';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER referral_packet_limits BEFORE INSERT ON "ClinicalReferralPacket" FOR EACH ROW EXECUTE FUNCTION referral_packet_limits();
