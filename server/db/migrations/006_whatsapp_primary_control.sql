CREATE TABLE IF NOT EXISTS whatsapp_primary_control (id integer PRIMARY KEY CHECK (id = 1), disabled boolean NOT NULL DEFAULT false);
INSERT INTO whatsapp_primary_control (id, disabled) VALUES (1, false) ON CONFLICT (id) DO NOTHING;
