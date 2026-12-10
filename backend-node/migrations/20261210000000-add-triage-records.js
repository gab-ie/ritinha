const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);

const fields = {
    chief_complaint: 'VARCHAR(500)',
    narrative: 'VARCHAR(2000)',
    symptom_onset: 'VARCHAR(160)',
    symptom_duration: 'VARCHAR(160)',
    allergy_status: "VARCHAR(20) CHECK (allergy_status IN ('desconhecida', 'ausencia_relatada', 'presenca_relatada'))",
    allergy_details: "VARCHAR(1000) CHECK (allergy_details IS NULL OR allergy_status IS NOT DISTINCT FROM 'presenca_relatada')",
    relevant_history: 'VARCHAR(2000)',
    systolic_bp: 'SMALLINT CHECK (systolic_bp >= 0)',
    diastolic_bp: 'SMALLINT CHECK (diastolic_bp >= 0)',
    heart_rate: 'SMALLINT CHECK (heart_rate >= 0)',
    respiratory_rate: 'SMALLINT CHECK (respiratory_rate >= 0)',
    temperature_c: 'NUMERIC(4,1) CHECK (temperature_c <> \'NaN\'::numeric)',
    oxygen_saturation_pct: 'NUMERIC(4,1) CHECK (oxygen_saturation_pct BETWEEN 0 AND 100)',
    weight_kg: "NUMERIC(6,2) CHECK (weight_kg >= 0 AND weight_kg <> 'NaN'::numeric)",
    height_m: "NUMERIC(5,3) CHECK (height_m >= 0 AND height_m <> 'NaN'::numeric)",
    capillary_glucose: 'SMALLINT CHECK (capillary_glucose >= 0)',
    observations: 'VARCHAR(2000)',
    measurement_notes: 'VARCHAR(1000)',
    risk_classification: "VARCHAR(120) CHECK (risk_classification ~ '[^[:space:]]')",
    risk_protocol: 'VARCHAR(160) CHECK (risk_protocol IS NULL OR risk_classification IS NOT NULL)',
    risk_notes: 'VARCHAR(1000)',
    destination: "VARCHAR(20) CHECK (destination IN ('sala_espera', 'emergencia'))"
};
const columns = Object.keys(fields);

function attendanceGuard(ns, withFinalization) {
    return `CREATE OR REPLACE FUNCTION ${ns}.rita_guard_attendance_transition() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            IF (OLD.status = 'aguardando_triagem' AND (NEW.status = 'cancelado'
                OR (NEW.status = 'em_triagem' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id))))
                ${withFinalization ? `OR (OLD.status = 'em_triagem' AND NEW.status = 'aguardando_consulta' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id AND finalized_at IS NOT NULL))` : ''} THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Transição de atendimento indisponível.' USING ERRCODE = '23514';
        END; $fn$;`;
}

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = roles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para triagens.');
    const role = context.quoteIdentifier(application);
    const ns = context.quoteIdentifier(schema);
    await sequelize.transaction(async transaction => {
        await sequelize.query(`
            ALTER TABLE ${ns}.triages
                ${columns.map(column => `ADD COLUMN ${column} ${fields[column]}`).join(',\n                ')},
                ADD COLUMN version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
                ADD COLUMN risk_classified_by UUID REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                ADD COLUMN risk_classified_at TIMESTAMPTZ,
                ADD COLUMN finalized_by UUID REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                ADD COLUMN finalized_at TIMESTAMPTZ,
                ADD CONSTRAINT triages_attendance_identity UNIQUE (id, attendance_id),
                ADD CONSTRAINT triages_risk_author_check CHECK (
                    (risk_classification IS NULL AND num_nonnulls(risk_classified_by, risk_classified_at) = 0)
                    OR (risk_classification IS NOT NULL AND risk_classified_by IS NOT DISTINCT FROM started_by
                        AND risk_classified_at IS NOT NULL AND risk_classified_at >= started_at)
                ),
                ADD CONSTRAINT triages_finalization_check CHECK (
                    (finalized_at IS NULL AND finalized_by IS NULL)
                    OR (finalized_at IS NOT NULL AND finalized_at >= started_at
                        AND finalized_by IS NOT DISTINCT FROM started_by
                        AND chief_complaint IS NOT NULL AND chief_complaint ~ '[^[:space:]]'
                        AND risk_classification IS NOT NULL AND destination IS NOT DISTINCT FROM 'sala_espera')
                );

            GRANT SELECT (${columns.join(', ')}, version, risk_classified_by, risk_classified_at, finalized_by, finalized_at),
                UPDATE (${columns.join(', ')}, finalized_by) ON TABLE ${ns}.triages TO ${role};

            CREATE FUNCTION ${ns}.rita_guard_triage_update() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
            BEGIN
                IF OLD.finalized_at IS NOT NULL OR NOT EXISTS (
                    SELECT 1 FROM ${ns}.attendances WHERE id = OLD.attendance_id AND status = 'em_triagem'
                ) THEN
                    RAISE EXCEPTION 'Registro de triagem indisponível para alterações.' USING ERRCODE = '23514';
                END IF;
                NEW.version := OLD.version + 1;
                NEW.updated_at := GREATEST(statement_timestamp(), OLD.updated_at);
                IF NEW.risk_classification IS NULL THEN
                    NEW.risk_classified_by := NULL;
                    NEW.risk_classified_at := NULL;
                ELSIF (NEW.risk_classification, NEW.risk_protocol) IS DISTINCT FROM (OLD.risk_classification, OLD.risk_protocol) THEN
                    NEW.risk_classified_by := OLD.started_by;
                    NEW.risk_classified_at := NEW.updated_at;
                END IF;
                IF NEW.finalized_by IS NOT NULL THEN
                    NEW.finalized_at := NEW.updated_at;
                END IF;
                RETURN NEW;
            END; $fn$;
            CREATE TRIGGER triages_guard_update BEFORE UPDATE ON ${ns}.triages
                FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_guard_triage_update();

            ${attendanceGuard(ns, true)}
            CREATE FUNCTION ${ns}.rita_check_triage_finalization() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM ${ns}.attendances WHERE id = NEW.attendance_id AND status = 'aguardando_consulta'
                ) THEN
                    RAISE EXCEPTION 'A conclusão requer o encaminhamento à consulta.' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END; $fn$;
            CREATE CONSTRAINT TRIGGER triages_check_finalization AFTER UPDATE ON ${ns}.triages
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.finalized_at IS NOT NULL)
                EXECUTE FUNCTION ${ns}.rita_check_triage_finalization();
            REVOKE ALL ON FUNCTION ${ns}.rita_guard_triage_update(), ${ns}.rita_check_triage_finalization() FROM PUBLIC, ${role};

            CREATE TABLE ${ns}.triage_events (
                id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
                triage_id UUID NOT NULL,
                attendance_id UUID NOT NULL,
                actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                operation VARCHAR(20) NOT NULL,
                changed_fields TEXT[] NOT NULL CHECK (cardinality(changed_fields) > 0 AND array_position(changed_fields, NULL) IS NULL),
                previous_status VARCHAR(24),
                next_status VARCHAR(24),
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                FOREIGN KEY (triage_id, attendance_id) REFERENCES ${ns}.triages (id, attendance_id) ON DELETE RESTRICT,
                CHECK (
                    (operation = 'triage_updated' AND num_nonnulls(previous_status, next_status) = 0
                        AND changed_fields <@ ARRAY[${columns.map(column => `'${column}'`).join(', ')}])
                    OR (operation = 'triage_finalized' AND previous_status IS NOT DISTINCT FROM 'em_triagem'
                        AND next_status IS NOT DISTINCT FROM 'aguardando_consulta'
                        AND changed_fields = ARRAY['finalized_by','finalized_at'])
                )
            );
            CREATE INDEX triage_events_history_idx ON ${ns}.triage_events (triage_id, occurred_at);
            CREATE UNIQUE INDEX triage_events_one_finalization ON ${ns}.triage_events (triage_id) WHERE operation = 'triage_finalized';
            REVOKE ALL ON TABLE ${ns}.triage_events FROM PUBLIC, ${role};
            GRANT INSERT (triage_id, attendance_id, actor_id, operation, changed_fields, previous_status, next_status)
                ON TABLE ${ns}.triage_events TO ${role};
        `, { transaction });
        const [unexpected] = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) a
            WHERE c.oid = $table::regclass AND a.grantee <> c.relowner
            UNION ALL
            SELECT 1 WHERE pg_catalog.has_table_privilege($role::name, $table, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                OR pg_catalog.has_any_column_privilege($role::name, $table, 'SELECT, UPDATE, REFERENCES')
        `, { bind: { table: ns + '.triage_events', role: application }, transaction });
        if (unexpected.length) throw new Error('Privilégios padrão indevidos na auditoria clínica.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.attendances, ${ns}.triages, ${ns}.triage_events IN ACCESS EXCLUSIVE MODE;
        DO $fn$ BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.triages WHERE version <> 0
                OR num_nonnulls(${columns.join(', ')}, risk_classified_at, finalized_at) > 0)
                OR EXISTS (SELECT 1 FROM ${ns}.triage_events) THEN
                RAISE EXCEPTION 'Reversão recusada para preservar os registros clínicos.' USING ERRCODE = '23514';
            END IF;
        END; $fn$;
        ${attendanceGuard(ns, false)}
        DROP TABLE ${ns}.triage_events RESTRICT;
        DROP TRIGGER triages_guard_update ON ${ns}.triages;
        DROP TRIGGER triages_check_finalization ON ${ns}.triages;
        DROP FUNCTION ${ns}.rita_guard_triage_update(), ${ns}.rita_check_triage_finalization();
        ALTER TABLE ${ns}.triages DROP CONSTRAINT triages_attendance_identity,
            ${[...columns, 'version', 'risk_classified_by', 'risk_classified_at', 'finalized_by', 'finalized_at']
        .map(column => 'DROP COLUMN ' + column).join(', ')};
    `, { transaction }));
}

module.exports = { up, down };
