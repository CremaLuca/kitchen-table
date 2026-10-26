-- Custom SQL migration file, put your code below! --
UPDATE accounts
SET type = CASE lower(btrim(type)) WHEN 'checking account' THEN 'checking' ELSE lower(btrim(type)) END
WHERE lower(btrim(type)) IN ('cash', 'checking', 'checking account', 'savings', 'investments', 'benefits', 'lending');