-- Tenant-2-only employee deduplication.
-- Execute only after reviewing tenant_2_employee_duplicates_preview.sql.
-- Any uniqueness/FK conflict aborts this transaction without partial cleanup.

-- Repoint known and catalog-discovered references, then delete only duplicate
-- employee rows from tenant 2. Any uniqueness/FK conflict aborts this transaction.
BEGIN;
SELECT set_config('app.tenant_id', '2', true);

CREATE TEMP TABLE employee_dedup_map
ON COMMIT DROP
AS
WITH ranked AS (
  SELECT
    id,
    FIRST_VALUE(id) OVER (
      PARTITION BY LOWER(name)
      ORDER BY id
    ) AS keep_id
  FROM public.employees
  WHERE tenant_id = 2
)
SELECT id AS duplicate_id, keep_id
FROM ranked
WHERE id <> keep_id;

DO $$
DECLARE
  r RECORD;
  tenant_filter TEXT;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.users duplicate_user
    JOIN pg_temp.employee_dedup_map m
      ON m.duplicate_id = duplicate_user.employee_id
    JOIN public.users keeper_user
      ON keeper_user.employee_id = m.keep_id
    WHERE duplicate_user.tenant_id = 2
      AND keeper_user.tenant_id = 2
  ) THEN
    RAISE EXCEPTION
      'A duplicate employee and its keeper are both linked to user accounts; resolve those account links before retrying';
  END IF;

  -- Do not silently discard conflicting skill levels or scoring attributes.
  IF EXISTS (
    SELECT 1
    FROM pg_temp.employee_dedup_map m
    JOIN public.employee_skills duplicate_skill
      ON duplicate_skill.employee_id = m.duplicate_id
    JOIN public.employee_skills keeper_skill
      ON keeper_skill.employee_id = m.keep_id
     AND keeper_skill.skill_id = duplicate_skill.skill_id
  ) OR EXISTS (
    SELECT 1
    FROM pg_temp.employee_dedup_map m
    JOIN public.employee_skills duplicate_skill
      ON duplicate_skill.employee_id = m.duplicate_id
    GROUP BY m.keep_id, duplicate_skill.skill_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Duplicate employees have overlapping skill rows; merge those skill values manually before retrying';
  END IF;

  -- Repoint the remaining, non-conflicting employee-skill rows.
  UPDATE public.employee_skills duplicate_skill
  SET employee_id = m.keep_id
  FROM pg_temp.employee_dedup_map m
  WHERE duplicate_skill.employee_id = m.duplicate_id;

  -- Repoint every public table's employee_id column, including soft references.
  FOR r IN
    SELECT
      c.table_schema,
      c.table_name,
      BOOL_OR(c.column_name = 'tenant_id') AS has_tenant_id
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema
     AND t.table_name = c.table_name
     AND t.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public'
      AND c.column_name = 'employee_id'
      AND c.table_name NOT IN ('employees', 'employee_skills')
    GROUP BY c.table_schema, c.table_name
  LOOP
    tenant_filter := CASE
      WHEN r.has_tenant_id THEN ' AND dep.tenant_id = 2'
      ELSE ''
    END;

    EXECUTE format(
      'UPDATE %I.%I AS dep
       SET employee_id = m.keep_id
       FROM pg_temp.employee_dedup_map AS m
       WHERE dep.employee_id = m.duplicate_id%s',
      r.table_schema,
      r.table_name,
      tenant_filter
    );
  END LOOP;

  -- Also handle FK columns with a name other than employee_id, including
  -- references in schemas other than public.
  FOR r IN
    SELECT DISTINCT
      child_ns.nspname AS child_schema,
      child.relname AS child_table,
      child_col.attname AS child_column,
      EXISTS (
        SELECT 1
        FROM pg_attribute tenant_col
        WHERE tenant_col.attrelid = child.oid
          AND tenant_col.attname = 'tenant_id'
          AND tenant_col.attnum > 0
          AND NOT tenant_col.attisdropped
      ) AS has_tenant_id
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
      AND parent_col.attname = 'id'
  LOOP
    tenant_filter := CASE
      WHEN r.has_tenant_id THEN ' AND dep.tenant_id = 2'
      ELSE ''
    END;

    EXECUTE format(
      'UPDATE %I.%I AS dep
       SET %I = m.keep_id
       FROM pg_temp.employee_dedup_map AS m
       WHERE dep.%I = m.duplicate_id%s',
      r.child_schema,
      r.child_table,
      r.child_column,
      r.child_column,
      tenant_filter
    );
  END LOOP;
END
$$;

-- Recommendation tables store employee IDs in arrays rather than FKs.
UPDATE public.recommendation_request rr
SET must_include = (
  SELECT COALESCE(ARRAY_AGG(mapped.employee_id ORDER BY mapped.first_position), '{}'::INTEGER[])
  FROM (
    SELECT
      COALESCE(m.keep_id, ids.employee_id) AS employee_id,
      MIN(ids.position) AS first_position
    FROM UNNEST(rr.must_include) WITH ORDINALITY AS ids(employee_id, position)
    LEFT JOIN pg_temp.employee_dedup_map m
      ON m.duplicate_id = ids.employee_id
    GROUP BY COALESCE(m.keep_id, ids.employee_id)
  ) mapped
)
WHERE rr.tenant_id = 2
  AND EXISTS (
    SELECT 1
    FROM UNNEST(rr.must_include) AS ids(employee_id)
    JOIN pg_temp.employee_dedup_map m ON m.duplicate_id = ids.employee_id
  );

UPDATE public.recommendation_request rr
SET avoid = (
  SELECT COALESCE(ARRAY_AGG(mapped.employee_id ORDER BY mapped.first_position), '{}'::INTEGER[])
  FROM (
    SELECT
      COALESCE(m.keep_id, ids.employee_id) AS employee_id,
      MIN(ids.position) AS first_position
    FROM UNNEST(rr.avoid) WITH ORDINALITY AS ids(employee_id, position)
    LEFT JOIN pg_temp.employee_dedup_map m
      ON m.duplicate_id = ids.employee_id
    GROUP BY COALESCE(m.keep_id, ids.employee_id)
  ) mapped
)
WHERE rr.tenant_id = 2
  AND EXISTS (
    SELECT 1
    FROM UNNEST(rr.avoid) AS ids(employee_id)
    JOIN pg_temp.employee_dedup_map m ON m.duplicate_id = ids.employee_id
  );

UPDATE public.recommendation_result rr
SET member_ids = (
  SELECT COALESCE(ARRAY_AGG(mapped.employee_id ORDER BY mapped.first_position), '{}'::INTEGER[])
  FROM (
    SELECT
      COALESCE(m.keep_id, ids.employee_id) AS employee_id,
      MIN(ids.position) AS first_position
    FROM UNNEST(rr.member_ids) WITH ORDINALITY AS ids(employee_id, position)
    LEFT JOIN pg_temp.employee_dedup_map m
      ON m.duplicate_id = ids.employee_id
    GROUP BY COALESCE(m.keep_id, ids.employee_id)
  ) mapped
)
WHERE rr.tenant_id = 2
  AND EXISTS (
    SELECT 1
    FROM UNNEST(rr.member_ids) AS ids(employee_id)
    JOIN pg_temp.employee_dedup_map m ON m.duplicate_id = ids.employee_id
  );

UPDATE public.staffing_decision sd
SET chosen_member_ids = (
  SELECT COALESCE(ARRAY_AGG(mapped.employee_id ORDER BY mapped.first_position), '{}'::INTEGER[])
  FROM (
    SELECT
      COALESCE(m.keep_id, ids.employee_id) AS employee_id,
      MIN(ids.position) AS first_position
    FROM UNNEST(sd.chosen_member_ids) WITH ORDINALITY AS ids(employee_id, position)
    LEFT JOIN pg_temp.employee_dedup_map m
      ON m.duplicate_id = ids.employee_id
    GROUP BY COALESCE(m.keep_id, ids.employee_id)
  ) mapped
)
WHERE sd.tenant_id = 2
  AND EXISTS (
    SELECT 1
    FROM UNNEST(sd.chosen_member_ids) AS ids(employee_id)
    JOIN pg_temp.employee_dedup_map m ON m.duplicate_id = ids.employee_id
  );

DELETE FROM public.employees e
USING pg_temp.employee_dedup_map m
WHERE e.id = m.duplicate_id
  AND e.tenant_id = 2;

COMMIT;
