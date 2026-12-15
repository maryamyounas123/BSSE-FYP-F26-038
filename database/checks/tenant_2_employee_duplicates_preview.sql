-- Read-only preflight for tenant-2 employee deduplication.

-- Inventory every FK that references public.employees.
SELECT
  fk.conname AS constraint_name,
  format('%I.%I', child_ns.nspname, child.relname) AS referencing_table,
  string_agg(format('%I', child_col.attname), ', ' ORDER BY child_key.ordinality)
    AS referencing_columns,
  string_agg(format('%I', parent_col.attname), ', ' ORDER BY child_key.ordinality)
    AS referenced_columns,
  pg_get_constraintdef(fk.oid) AS definition
FROM pg_constraint fk
JOIN pg_class child ON child.oid = fk.conrelid
JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
CROSS JOIN LATERAL unnest(fk.conkey) WITH ORDINALITY
  AS child_key(attnum, ordinality)
JOIN LATERAL unnest(fk.confkey) WITH ORDINALITY
  AS parent_key(attnum, ordinality)
  ON parent_key.ordinality = child_key.ordinality
JOIN pg_attribute child_col
  ON child_col.attrelid = child.oid
 AND child_col.attnum = child_key.attnum
JOIN pg_attribute parent_col
  ON parent_col.attrelid = fk.confrelid
 AND parent_col.attnum = parent_key.attnum
WHERE fk.contype = 'f'
  AND fk.confrelid = 'public.employees'::regclass
GROUP BY fk.oid, fk.conname, child_ns.nspname, child.relname
ORDER BY referencing_table, constraint_name;

-- Preview duplicate groups; this read-only transaction respects forced RLS.
BEGIN;
SELECT set_config('app.tenant_id', '2', true);

WITH ranked AS (
  SELECT
    id,
    name,
    LOWER(name) AS normalized_name,
    FIRST_VALUE(id) OVER (
      PARTITION BY LOWER(name)
      ORDER BY id
    ) AS keep_id,
    ROW_NUMBER() OVER (
      PARTITION BY LOWER(name)
      ORDER BY id
    ) AS position
  FROM public.employees
  WHERE tenant_id = 2
)
SELECT
  normalized_name,
  MIN(name) AS sample_name,
  MIN(keep_id) AS keep_id,
  ARRAY_AGG(id ORDER BY id) AS all_ids,
  ARRAY_AGG(id ORDER BY id) FILTER (WHERE position > 1) AS duplicate_ids
FROM ranked
GROUP BY normalized_name
HAVING COUNT(*) > 1
ORDER BY normalized_name;

ROLLBACK;
