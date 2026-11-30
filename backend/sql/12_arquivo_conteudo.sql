BEGIN;
ALTER TABLE safradireta.arquivo ADD COLUMN IF NOT EXISTS conteudo bytea;
COMMIT;
