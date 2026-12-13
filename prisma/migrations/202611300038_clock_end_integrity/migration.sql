ALTER TABLE "TimeClockSession" ADD CONSTRAINT time_clock_closed_end CHECK((status='CLOSED')=("endedAt" IS NOT NULL));
