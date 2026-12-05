// MÁV (trains) and some Volán feeds define their service days only in calendar.txt (weekday patterns with a date range) and
// have no calendar_dates rows. Departures, variants and the schedule read calendar_dates (exception_type 1, as BKK does), so
// the import writes the days the weekday patterns give into it, for the days that matter (a little back, a few months ahead).
// A day that already has any row for the service (an added or a removed day) is left alone.
export const EXPAND_CALENDAR_SQL = `
  WITH RECURSIVE days(d) AS (
    SELECT date('now', '-2 day')
    UNION ALL SELECT date(d, '+1 day') FROM days WHERE d < date('now', '+120 day')
  )
  INSERT INTO calendar_dates (service_id, date, exception_type)
  SELECT c.service_id, CAST(strftime('%Y%m%d', d) AS INTEGER), 1
  FROM calendar c JOIN days
  WHERE CAST(strftime('%Y%m%d', d) AS INTEGER) BETWEEN c.start_date AND c.end_date
    AND (CASE strftime('%w', d) WHEN '0' THEN c.sunday WHEN '1' THEN c.monday WHEN '2' THEN c.tuesday WHEN '3' THEN c.wednesday
         WHEN '4' THEN c.thursday WHEN '5' THEN c.friday ELSE c.saturday END) = 1
    AND NOT EXISTS (SELECT 1 FROM calendar_dates x WHERE x.service_id = c.service_id AND x.date = CAST(strftime('%Y%m%d', d) AS INTEGER));
`;
