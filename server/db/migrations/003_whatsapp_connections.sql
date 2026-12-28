-- Add-only registry. Existing credentials, customer rows, routing, and inbox remain untouched.
CREATE TABLE IF NOT EXISTS whatsapp_connections (
  id serial PRIMARY KEY,
  label varchar(100) NOT NULL,
  waba_id varchar(30) NOT NULL,
  phone_number_id varchar(30) NOT NULL UNIQUE,
  coexistence boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
