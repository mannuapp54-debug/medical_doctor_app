CREATE INDEX idx_invoices_appointment_status
  ON invoices (appointment_id, status);
