// MÁV (trains) and some Volán feeds define their service days only in calendar.txt (weekday patterns with a date range) and
// have no calendar_dates rows. Departures, variants and the schedule read calendar_dates (exception_type 1, as BKK does), so
// the import writes the days the weekday patterns give into it, for the days that matter (a little back, a few months ahead).
// A day that already has any row for the service (an added or a removed day) is left alone.
const expandSql = (now: string) => `
  WITH RECURSIVE days(d) AS (
    SELECT date(${now}, '-2 day')
    UNION ALL SELECT date(d, '+1 day') FROM days WHERE d < date(${now}, '+120 day')
  )
  INSERT INTO calendar_dates (service_id, date, exception_type)
  SELECT c.service_id, CAST(strftime('%Y%m%d', d) AS INTEGER), 1
  FROM calendar c JOIN days
  WHERE CAST(strftime('%Y%m%d', d) AS INTEGER) BETWEEN c.start_date AND c.end_date
    AND (CASE strftime('%w', d) WHEN '0' THEN c.sunday WHEN '1' THEN c.monday WHEN '2' THEN c.tuesday WHEN '3' THEN c.wednesday
         WHEN '4' THEN c.thursday WHEN '5' THEN c.friday ELSE c.saturday END) = 1
    AND NOT EXISTS (SELECT 1 FROM calendar_dates x WHERE x.service_id = c.service_id AND x.date = CAST(strftime('%Y%m%d', d) AS INTEGER));
`;
export const EXPAND_CALENDAR_SQL = expandSql("'now'");

/**
 * For scripts on a local, read-only timetable.sqlite that predates the expansion (no train has a service day in it): a TEMP
 * copy of calendar_dates, which hides the real table on that connection, with the weekday patterns written out as of the day
 * the file's newest feed starts. Does nothing when the file already has them. Returns the day used, or null.
 */
export const prepareLocalCalendar = (sqlite: { exec(sql: string): void; prepare(sql: string): { get(): any } }): string | null => {
  const weekly = "monday + tuesday + wednesday + thursday + friday + saturday + sunday > 0";
  const missing = sqlite
    .prepare(
      `SELECT 1 AS missing WHERE EXISTS (SELECT 1 FROM calendar WHERE ${weekly})
         AND NOT EXISTS (SELECT 1 FROM calendar c JOIN calendar_dates cd ON cd.service_id = c.service_id WHERE ${weekly})`
    )
    .get();
  if (!missing) return null;
  const day = String(
    sqlite.prepare("SELECT MAX(feed_start_date) AS day FROM feed_info WHERE feed_start_date <= (SELECT MAX(date) FROM calendar_dates)").get()?.day ?? ""
  );
  const today = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
  sqlite.exec(`
    CREATE TEMP TABLE calendar_dates AS SELECT * FROM main.calendar_dates;
    CREATE INDEX temp.idx_temp_calendar_dates ON calendar_dates (date, exception_type);
    CREATE INDEX temp.idx_temp_calendar_dates_service ON calendar_dates (service_id, date);
    ${expandSql(`'${today}'`)}
  `);
  return today;
};
