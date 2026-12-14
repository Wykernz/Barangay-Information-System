-- Frozen companion to migration 0002. Not executed by this source checkpoint.
ALTER TABLE gis_boundaryversion ADD CONSTRAINT boundary_geometry_valid CHECK (
    (ST_SRID(geometry) = 4326 AND ST_NDims(geometry) = 2
     AND GeometryType(geometry) = 'MULTIPOLYGON'
     AND NOT ST_IsEmpty(geometry) AND ST_IsValid(geometry)) IS TRUE
);

CREATE FUNCTION bims_gis_require_strings(document jsonb, required text[])
RETURNS boolean LANGUAGE sql IMMUTABLE AS $fn$
    SELECT COALESCE(jsonb_typeof(document) = 'object'
        AND NOT EXISTS (SELECT 1 FROM unnest(required) AS k
            WHERE jsonb_typeof(document -> k) IS DISTINCT FROM 'string'
               OR btrim(document ->> k) = ''), false)
$fn$;

-- Defense in depth for this repository's concrete custom-user/auth tables.
-- The trusted service must still authenticate its actor; an actor FK is not identity proof.
CREATE FUNCTION bims_gis_actor_can(actor bigint, capability text)
RETURNS boolean LANGUAGE sql STABLE AS $fn$
    SELECT EXISTS (SELECT 1 FROM accounts_user u WHERE u.id = actor AND u.is_active
        AND NOT EXISTS (SELECT 1 FROM accounts_user_groups ug JOIN auth_group g ON g.id = ug.group_id
            WHERE ug.user_id = u.id AND g.name IN ('Healthcare Administrators','Health Workers'))
        AND EXISTS (SELECT 1 FROM auth_permission p JOIN django_content_type c ON c.id = p.content_type_id
            WHERE c.app_label = 'gis' AND p.codename = capability
              AND (EXISTS (SELECT 1 FROM accounts_user_user_permissions up
                    WHERE up.user_id = u.id AND up.permission_id = p.id)
                OR EXISTS (SELECT 1 FROM accounts_user_groups ug
                    JOIN auth_group_permissions gp ON gp.group_id = ug.group_id
                    WHERE ug.user_id = u.id AND gp.permission_id = p.id))))
$fn$;

CREATE FUNCTION bims_gis_boundary_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Boundary versions cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.approval_status <> 'draft' THEN
        RAISE EXCEPTION 'Register a draft before approval' USING ERRCODE = '23514';
    END IF;
    IF NOT bims_gis_actor_can(
        CASE WHEN TG_OP = 'INSERT' THEN NEW.created_by_id ELSE NEW.decided_by_id END,
        CASE WHEN TG_OP = 'INSERT' THEN 'register_boundaryversion'
             WHEN NEW.approval_status = 'approved' THEN 'approve_boundaryversion'
             ELSE 'reject_boundaryversion' END) THEN
        RAISE EXCEPTION 'Explicit boundary capability required' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.approval_status <> 'draft' OR NEW.approval_status NOT IN ('approved','rejected')
           OR (to_jsonb(OLD) - ARRAY['approval_status','approval_evidence','rejection_evidence',
                  'approved_by_id','approved_at','decided_by_id','decided_at'])
              IS DISTINCT FROM
              (to_jsonb(NEW) - ARRAY['approval_status','approval_evidence','rejection_evidence',
                  'approved_by_id','approved_at','decided_by_id','decided_at']) THEN
            RAISE EXCEPTION 'Boundary payload and terminal decision are immutable' USING ERRCODE = '23514';
        END IF;
    END IF;
    IF NOT bims_gis_require_strings(NEW.provenance,
        ARRAY['publisher','source_version','source_date','license_reference','staging_review_reference'])
       OR NOT bims_gis_require_strings(NEW.metric_policy,
        ARRAY['adapter','crs','units','complete_ring_semantics','acceptance_reference'])
       OR NEW.metric_policy ->> 'units' IS DISTINCT FROM 'metres' THEN
        RAISE EXCEPTION 'Explicit provenance and metric policy required' USING ERRCODE = '23514';
    END IF;
    IF NEW.geometry_digest IS DISTINCT FROM encode(sha256(ST_AsEWKB(NEW.geometry,'XDR')), 'hex')
       OR EXISTS (SELECT 1 FROM ST_DumpPoints(NEW.geometry) AS p
            WHERE NOT (ST_X(p.geom) BETWEEN -180 AND 180 AND ST_Y(p.geom) BETWEEN -90 AND 90)) THEN
        RAISE EXCEPTION 'Invalid geometry digest or WGS84 coordinate range' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER boundary_guard BEFORE INSERT OR UPDATE OR DELETE ON gis_boundaryversion
FOR EACH ROW EXECUTE FUNCTION bims_gis_boundary_guard();

CREATE FUNCTION bims_gis_selection_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE boundary_row gis_boundaryversion%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Boundary selections cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF NOT bims_gis_actor_can(NEW.changed_by_id, 'activate_boundaryselection') THEN
        RAISE EXCEPTION 'Explicit activation capability required' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.scope_key IS DISTINCT FROM OLD.scope_key
                            OR NEW.revision IS NOT DISTINCT FROM OLD.revision) THEN
        RAISE EXCEPTION 'Selection identity is immutable; revision must advance' USING ERRCODE = '23514';
    END IF;
    IF NEW.active_boundary_id IS NOT NULL THEN
        SELECT * INTO boundary_row FROM gis_boundaryversion WHERE id = NEW.active_boundary_id FOR SHARE;
        IF NOT FOUND OR boundary_row.approval_status <> 'approved'
           OR boundary_row.scope_key IS DISTINCT FROM NEW.scope_key THEN
            RAISE EXCEPTION 'Only approved same-scope boundaries may activate' USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER selection_guard BEFORE INSERT OR UPDATE OR DELETE ON gis_boundaryselection
FOR EACH ROW EXECUTE FUNCTION bims_gis_selection_guard();

CREATE FUNCTION bims_gis_selection_history() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE old_revision uuid; old_boundary uuid;
BEGIN
    IF TG_OP = 'UPDATE' THEN old_revision := OLD.revision; old_boundary := OLD.active_boundary_id; END IF;
    IF NOT EXISTS (SELECT 1 FROM gis_boundaryactivation h
        WHERE h.selection_id = NEW.id AND h.new_revision = NEW.revision
          AND h.new_boundary_id IS NOT DISTINCT FROM NEW.active_boundary_id
          AND h.previous_revision IS NOT DISTINCT FROM old_revision
          AND h.previous_boundary_id IS NOT DISTINCT FROM old_boundary
          AND h.actor_id = NEW.changed_by_id) THEN
        RAISE EXCEPTION 'Selection requires exact activation history' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $fn$;
CREATE CONSTRAINT TRIGGER selection_history AFTER INSERT OR UPDATE ON gis_boundaryselection
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bims_gis_selection_history();

CREATE FUNCTION bims_gis_activation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE selected gis_boundaryselection%ROWTYPE;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Activation history is append-only' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO selected FROM gis_boundaryselection WHERE id = NEW.selection_id FOR UPDATE;
    IF NOT FOUND OR selected.revision IS DISTINCT FROM NEW.new_revision
       OR selected.active_boundary_id IS DISTINCT FROM NEW.new_boundary_id
       OR selected.changed_by_id IS DISTINCT FROM NEW.actor_id THEN
        RAISE EXCEPTION 'History does not match locked selection' USING ERRCODE = '23514';
    END IF;
    IF NEW.previous_revision IS NULL THEN
        IF NEW.previous_boundary_id IS NOT NULL OR EXISTS (
            SELECT 1 FROM gis_boundaryactivation WHERE selection_id = NEW.selection_id) THEN
            RAISE EXCEPTION 'Initial history must start empty' USING ERRCODE = '23514';
        END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM gis_boundaryactivation h
        WHERE h.selection_id = NEW.selection_id AND h.new_revision = NEW.previous_revision
          AND h.new_boundary_id IS NOT DISTINCT FROM NEW.previous_boundary_id) THEN
        RAISE EXCEPTION 'Previous activation history is required' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER activation_guard BEFORE INSERT OR UPDATE OR DELETE ON gis_boundaryactivation
FOR EACH ROW EXECUTE FUNCTION bims_gis_activation_guard();

CREATE FUNCTION bims_gis_validation_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE selected gis_boundaryselection%ROWTYPE; boundary_row gis_boundaryversion%ROWTYPE;
        location_row gis_housinglocation%ROWTYPE; unit_id uuid; expected_reason text; expected_status text;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Geographic validation evidence is append-only' USING ERRCODE = '23514';
    END IF;
    IF NOT bims_gis_actor_can(NEW.actor_id, 'revalidate_location') THEN
        RAISE EXCEPTION 'Explicit validation capability required' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO selected FROM gis_boundaryselection WHERE id = NEW.selection_id FOR UPDATE;
    IF NOT FOUND OR selected.revision IS DISTINCT FROM NEW.selection_revision
       OR selected.active_boundary_id IS DISTINCT FROM NEW.boundary_version_id THEN
        RAISE EXCEPTION 'Stale selection snapshot' USING ERRCODE = '23514';
    END IF;
    IF NEW.boundary_version_id IS NOT NULL THEN
        SELECT * INTO boundary_row FROM gis_boundaryversion WHERE id = NEW.boundary_version_id FOR SHARE;
        IF NOT FOUND OR boundary_row.approval_status <> 'approved'
           OR boundary_row.scope_key IS DISTINCT FROM selected.scope_key
           OR boundary_row.algorithm_version IS DISTINCT FROM NEW.algorithm_version
           OR boundary_row.metric_policy_version IS DISTINCT FROM NEW.metric_policy_version
           OR boundary_row.tolerance_policy_version IS DISTINCT FROM NEW.tolerance_policy_version
           OR boundary_row.tolerance_m IS DISTINCT FROM NEW.tolerance_m
           OR NEW.metric_evidence ->> 'geometry_digest' IS DISTINCT FROM boundary_row.geometry_digest THEN
            RAISE EXCEPTION 'Evidence policy or boundary snapshot mismatch' USING ERRCODE = '23514';
        END IF;
    END IF;
    SELECT housing_unit_id INTO unit_id FROM gis_housinglocation WHERE id = NEW.location_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing location revision' USING ERRCODE = '23503'; END IF;
    PERFORM 1 FROM households_housingunit WHERE id = unit_id FOR UPDATE;
    SELECT * INTO location_row FROM gis_housinglocation WHERE id = NEW.location_id FOR UPDATE;
    IF location_row.housing_unit_id IS DISTINCT FROM unit_id OR location_row.superseded_by_id IS NOT NULL
       OR (SELECT count(*) FROM gis_housinglocation
           WHERE housing_unit_id = unit_id AND superseded_by_id IS NULL) <> 1 THEN
        RAISE EXCEPTION 'Validation requires the unique current location revision' USING ERRCODE = '23514';
    END IF;
    IF (location_row.accuracy_m IS NULL AND NEW.accuracy_state <> 'missing')
       OR (location_row.accuracy_m IS NOT NULL AND (
           (location_row.accuracy_m::text IN ('NaN','Infinity','-Infinity') OR location_row.accuracy_m < 0)
           IS DISTINCT FROM (NEW.accuracy_state = 'invalid')))
       OR (location_row.accuracy_m IS NOT NULL
           AND location_row.accuracy_m::text NOT IN ('NaN','Infinity','-Infinity')
           AND location_row.accuracy_m >= 0 AND NEW.accuracy_state <> 'valid')
       OR (NEW.accuracy_state = 'valid' AND NEW.accuracy_m IS DISTINCT FROM location_row.accuracy_m) THEN
        RAISE EXCEPTION 'Accuracy snapshot differs from location' USING ERRCODE = '23514';
    END IF;
    IF NOT bims_gis_require_strings(NEW.metric_evidence,
        ARRAY['adapter_version','metric_policy_version'])
       OR NEW.metric_evidence ->> 'metric_policy_version' IS DISTINCT FROM NEW.metric_policy_version
       OR jsonb_typeof(NEW.input_issue) IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(NEW.input_issue) e WHERE e.key NOT IN ('accuracy','measurement')
            OR e.value NOT IN ('"negative"'::jsonb,'"nonfinite"'::jsonb,'"type"'::jsonb,'"missing"'::jsonb)) THEN
        RAISE EXCEPTION 'Invalid metric evidence or diagnostic codes' USING ERRCODE = '23514';
    END IF;
    IF NEW.measurement_state = 'valid' AND NOT bims_gis_require_strings(NEW.metric_evidence,
        ARRAY['postgis_version','geos_version','gdal_version']) THEN
        RAISE EXCEPTION 'Native adapter version evidence required' USING ERRCODE = '23514';
    END IF;
    IF (NEW.accuracy_state = 'valid' AND NEW.input_issue ? 'accuracy')
       OR (NEW.accuracy_state = 'missing' AND NEW.input_issue ->> 'accuracy' IS DISTINCT FROM 'missing')
       OR (NEW.accuracy_state = 'invalid' AND COALESCE(NEW.input_issue ->> 'accuracy','') NOT IN ('negative','nonfinite','type'))
       OR (NEW.measurement_state = 'valid' AND NEW.input_issue ? 'measurement')
       OR (NEW.measurement_state = 'missing' AND NEW.input_issue ->> 'measurement' IS DISTINCT FROM 'missing')
       OR (NEW.measurement_state = 'invalid' AND COALESCE(NEW.input_issue ->> 'measurement','') NOT IN ('negative','nonfinite','type')) THEN
        RAISE EXCEPTION 'Diagnostic codes must match input states' USING ERRCODE = '23514';
    END IF;
    IF NEW.algorithm_version <> 'geographic-uncertainty/1' THEN
        RAISE EXCEPTION 'Unsupported classification algorithm' USING ERRCODE = '23514';
    END IF;
    expected_status := 'UNKNOWN';
    IF NEW.boundary_version_id IS NULL THEN expected_reason := 'MISSING_BOUNDARY';
    ELSIF NEW.accuracy_state = 'missing' THEN expected_reason := 'MISSING_ACCURACY';
    ELSIF NEW.accuracy_state = 'invalid' THEN expected_reason := 'INVALID_ACCURACY';
    ELSIF NEW.measurement_state <> 'valid' THEN expected_reason := 'INVALID_MEASUREMENT';
    ELSE
        expected_status := 'UNCERTAIN';
        IF NEW.distance_to_boundary_m = 0 THEN expected_reason := 'ON_BOUNDARY';
        ELSIF NEW.distance_to_boundary_m <= NEW.accuracy_m THEN expected_reason := 'TOUCHES_OR_CROSSES_BOUNDARY';
        ELSIF NEW.distance_to_boundary_m <= NEW.accuracy_m + NEW.tolerance_m THEN expected_reason := 'WITHIN_TOLERANCE';
        ELSIF NEW.center_inside THEN expected_status := 'INSIDE'; expected_reason := 'INTERIOR_CLEARANCE';
        ELSE expected_status := 'OUTSIDE'; expected_reason := 'EXTERIOR_CLEARANCE'; END IF;
    END IF;
    IF NEW.classification IS DISTINCT FROM expected_status OR NEW.reason IS DISTINCT FROM expected_reason THEN
        RAISE EXCEPTION 'Classification does not match stored metric inputs' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER validation_guard BEFORE INSERT OR UPDATE OR DELETE ON gis_locationgeographicvalidation
FOR EACH ROW EXECUTE FUNCTION bims_gis_validation_guard();

CREATE FUNCTION bims_gis_require_audit() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE expected_action text; expected_actor bigint; operation uuid;
BEGIN
    IF TG_TABLE_NAME = 'gis_boundaryversion' THEN
        IF TG_OP = 'INSERT' THEN expected_action := 'gis.boundary.register'; expected_actor := NEW.created_by_id;
        ELSIF NEW.approval_status = 'approved' THEN expected_action := 'gis.boundary.approve'; expected_actor := NEW.decided_by_id;
        ELSE expected_action := 'gis.boundary.reject'; expected_actor := NEW.decided_by_id; END IF;
    ELSIF TG_TABLE_NAME = 'gis_boundaryactivation' THEN
        expected_action := 'gis.boundary.activate'; expected_actor := NEW.actor_id; operation := NEW.operation_id;
    ELSE
        expected_action := 'gis.location.validate'; expected_actor := NEW.actor_id; operation := NEW.operation_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM audit_auditevent a
        WHERE a.target_type = replace(TG_TABLE_NAME,'gis_','gis.') AND a.target_id = NEW.id
          AND a.action = expected_action AND a.actor_id = expected_actor
          AND a.metadata ->> 'gis_transaction' = pg_current_xact_id()::text
          AND (operation IS NULL OR a.metadata ->> 'operation_id' = operation::text)) THEN
        RAISE EXCEPTION 'Matching transactional GIS audit event required' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $fn$;
CREATE CONSTRAINT TRIGGER boundary_audit AFTER INSERT OR UPDATE ON gis_boundaryversion
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bims_gis_require_audit();
CREATE CONSTRAINT TRIGGER activation_audit AFTER INSERT ON gis_boundaryactivation
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bims_gis_require_audit();
CREATE CONSTRAINT TRIGGER validation_audit AFTER INSERT ON gis_locationgeographicvalidation
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION bims_gis_require_audit();

CREATE FUNCTION bims_gis_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.target_type IN ('gis.boundaryversion','gis.boundaryactivation','gis.locationgeographicvalidation') THEN
            -- Server-stamped root transaction identity also works across savepoints.
            NEW.metadata := jsonb_set(NEW.metadata, '{gis_transaction}', to_jsonb(pg_current_xact_id()::text));
        END IF;
        RETURN NEW;
    END IF;
    IF OLD.target_type IN ('gis.boundaryversion','gis.boundaryactivation','gis.locationgeographicvalidation')
       OR (TG_OP = 'UPDATE' AND NEW.target_type IN
           ('gis.boundaryversion','gis.boundaryactivation','gis.locationgeographicvalidation')) THEN
        RAISE EXCEPTION 'Protected GIS audit evidence is immutable' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $fn$;
CREATE TRIGGER gis_audit_guard BEFORE INSERT OR UPDATE OR DELETE ON audit_auditevent
FOR EACH ROW EXECUTE FUNCTION bims_gis_audit_guard();

CREATE FUNCTION bims_gis_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
    RAISE EXCEPTION 'Protected GIS tables cannot be truncated' USING ERRCODE = '23514';
END $fn$;
CREATE TRIGGER boundary_no_truncate BEFORE TRUNCATE ON gis_boundaryversion
FOR EACH STATEMENT EXECUTE FUNCTION bims_gis_no_truncate();
CREATE TRIGGER selection_no_truncate BEFORE TRUNCATE ON gis_boundaryselection
FOR EACH STATEMENT EXECUTE FUNCTION bims_gis_no_truncate();
CREATE TRIGGER activation_no_truncate BEFORE TRUNCATE ON gis_boundaryactivation
FOR EACH STATEMENT EXECUTE FUNCTION bims_gis_no_truncate();
CREATE TRIGGER validation_no_truncate BEFORE TRUNCATE ON gis_locationgeographicvalidation
FOR EACH STATEMENT EXECUTE FUNCTION bims_gis_no_truncate();
