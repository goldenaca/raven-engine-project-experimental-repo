-- Allow frontend (anon key) to read event logs for the dashboard
CREATE POLICY "Anon read-only access" ON event_log
  FOR SELECT TO anon USING (true);
