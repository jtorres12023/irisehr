ALTER TABLE "ReportRun" DROP CONSTRAINT "ReportRun_metricKeys_check";
ALTER TABLE "ReportRun" ADD CONSTRAINT "ReportRun_metricKeys_check" CHECK(cardinality("metricKeys") BETWEEN 1 AND 16);
