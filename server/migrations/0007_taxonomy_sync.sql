CREATE OR REPLACE FUNCTION hx_slugify(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN s = '' THEN 'x-' || substr(md5(lower(btrim(coalesce(t, '')))), 1, 10)
    ELSE s
  END
  FROM (SELECT btrim(regexp_replace(replace(replace(lower(btrim(coalesce(t, ''))), '+', ' plus '), '#', ' sharp '), '[^a-z0-9]+', '-', 'g'), '-') AS s) q
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hx_canon_one(kind text, n text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := btrim(coalesce(n, '')); s text; canon text;
BEGIN
  IF v = '' THEN RETURN ''; END IF;
  s := hx_slugify(v);
  EXECUTE format('INSERT INTO %I (name, slug) VALUES ($1, $2) ON CONFLICT (slug) DO NOTHING', kind) USING v, s;
  EXECUTE format('SELECT name FROM %I WHERE slug = $1', kind) INTO canon USING s;
  RETURN canon;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hx_canon_names(kind text, names jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE n text; canon text; out jsonb := '[]'::jsonb; seen text[] := '{}';
BEGIN
  IF names IS NULL OR jsonb_typeof(names) <> 'array' THEN RETURN '[]'::jsonb; END IF;
  FOR n IN SELECT jsonb_array_elements_text(names) LOOP
    canon := hx_canon_one(kind, n);
    CONTINUE WHEN canon = '';
    IF NOT (hx_slugify(canon) = ANY (seen)) THEN seen := seen || hx_slugify(canon); out := out || to_jsonb(canon); END IF;
  END LOOP;
  RETURN out;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hx_projects_taxonomy_before() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.category := hx_canon_one('categories', NEW.category);
  NEW.tags := hx_canon_names('tags', NEW.tags);
  NEW.technologies := hx_canon_names('technologies', NEW.technologies);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hx_projects_taxonomy_after() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM project_tags WHERE project_id = NEW.id;
  INSERT INTO project_tags (project_id, tag_id)
    SELECT NEW.id, t.id FROM tags t WHERE t.name IN (SELECT jsonb_array_elements_text(NEW.tags));
  DELETE FROM project_technologies WHERE project_id = NEW.id;
  INSERT INTO project_technologies (project_id, technology_id)
    SELECT NEW.id, t.id FROM technologies t WHERE t.name IN (SELECT jsonb_array_elements_text(NEW.technologies));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER projects_taxonomy_before BEFORE INSERT OR UPDATE OF category, tags, technologies ON projects
  FOR EACH ROW EXECUTE FUNCTION hx_projects_taxonomy_before();
--> statement-breakpoint
CREATE TRIGGER projects_taxonomy_after AFTER INSERT OR UPDATE OF tags, technologies ON projects
  FOR EACH ROW EXECUTE FUNCTION hx_projects_taxonomy_after();
--> statement-breakpoint
UPDATE projects SET category = category, tags = tags, technologies = technologies;
