-- Add only. Existing candidate numbers remain disabled and legacy messages stay unlabeled.
ALTER TABLE whatsapp_connections ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS waba_id varchar(30);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS phone_number_id varchar(30);
