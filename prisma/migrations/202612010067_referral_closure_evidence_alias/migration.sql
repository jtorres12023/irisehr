CREATE OR REPLACE FUNCTION referral_closed_current(p text,r text) RETURNS boolean LANGUAGE plpgsql STABLE AS $$ DECLARE closed "ClinicalReferralEvent";ref "ClinicalReferral";rev "ClinicalOrderFollowEvent";ex "ClinicalOrderFollowEvent";contact "ClinicalOrderFollowEvent";task "WorkTask";current_evidence jsonb;BEGIN
 SELECT * INTO ref FROM "ClinicalReferral" WHERE "practiceId"=p AND id=r;
 SELECT * INTO closed FROM "ClinicalReferralEvent" WHERE "practiceId"=p AND "referralId"=r AND kind='CLOSED' AND version>COALESCE((SELECT max(version) FROM "ClinicalReferralEvent" WHERE "practiceId"=p AND "referralId"=r AND kind='REOPENED'),0) ORDER BY version DESC LIMIT 1;
 IF closed.id IS NULL THEN RETURN false;END IF;
 current_evidence:=clinical_order_review_evidence(p,ref."orderId");IF closed.source->'receiptEvidence'<>current_evidence THEN RETURN false;END IF;
 SELECT * INTO rev FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REVIEW' AND evidence=clinical_order_review_evidence(p,ref."orderId") AND version>COALESCE((SELECT max(version) FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REOPEN'),0) ORDER BY version DESC LIMIT 1;
 SELECT * INTO ex FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='EXCEPTION' AND evidence=clinical_order_review_evidence(p,ref."orderId") AND version>COALESCE((SELECT max(version) FROM "ClinicalOrderFollowEvent" WHERE "practiceId"=p AND "orderId"=ref."orderId" AND kind='REOPEN'),0) ORDER BY version DESC LIMIT 1;
 IF closed.data->>'mode'='EXCEPTION' THEN RETURN ex.id IS NOT NULL AND ex.id=closed.data->>'exceptionId';END IF;
 IF rev.id IS NULL OR ex.id IS NOT NULL OR rev.id IS DISTINCT FROM closed.data->>'reviewId' OR rev.data->>'resultsComplete'<>'true' THEN RETURN false;END IF;
 IF rev.data->>'notification'='REQUIRED' THEN
 SELECT * INTO contact FROM "ClinicalOrderFollowEvent" c WHERE c."practiceId"=p AND c."orderId"=ref."orderId" AND c.kind='CONTACT' AND c.data->>'reviewId'=rev.id AND NOT EXISTS(SELECT FROM "ClinicalOrderFollowEvent" v WHERE v."practiceId"=p AND v."orderId"=ref."orderId" AND v.kind='VOID_CONTACT' AND v.data->>'contactId'=c.id) ORDER BY version DESC LIMIT 1;
 IF contact.id IS NULL OR contact.data->>'outcome'<>'REACHED' THEN RETURN false;END IF;END IF;
 IF COALESCE(rev.data->>'taskId','')<>'' THEN SELECT * INTO task FROM "WorkTask" WHERE "practiceId"=p AND id=rev.data->>'taskId';IF task.id IS NULL OR task.status<>'COMPLETED' THEN RETURN false;END IF;END IF;
 RETURN true;END $$;
