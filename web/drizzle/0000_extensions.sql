-- Custom SQL migration file, put your code below! --
-- Case-insensitive emails (users.email, claims.email). citext is a trusted extension, so the database
-- owner (dtt_migrator) can create it without superuser rights. uuidv7() and gen_random_uuid() are built in.
CREATE EXTENSION IF NOT EXISTS citext;
