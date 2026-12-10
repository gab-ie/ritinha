const { QueryTypes } = require('sequelize');

const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);
const fields = {
    reason: 'VARCHAR(2000)', present_illness: 'VARCHAR(4000)', reported_symptoms: 'VARCHAR(2000)',
    personal_history: 'VARCHAR(2000)', family_history: 'VARCHAR(2000)', current_medications: 'VARCHAR(2000)',
    allergies: 'VARCHAR(2000)', physical_exam: 'VARCHAR(4000)', clinical_findings: 'VARCHAR(2000)',
    exam_results: 'VARCHAR(2000)', identified_problems: 'VARCHAR(2000)', diagnostic_hypotheses: 'VARCHAR(2000)',
    diagnosis: 'VARCHAR(2000)', icd10_code: "VARCHAR(5) CHECK (icd10_code ~ '^[A-Z][0-9]{2}([.][0-9])?$')",
    management: 'VARCHAR(4000)', requested_exams: 'VARCHAR(2000)', instructions: 'VARCHAR(2000)',
    follow_up_interval: 'VARCHAR(160)', follow_up_date: "DATE CHECK (follow_up_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31')",
    follow_up_service: 'VARCHAR(160)', follow_up_notes: 'VARCHAR(2000)'
};
const columns = Object.keys(fields);

function attendanceGuard(ns, withConsultations) {
    return `CREATE OR REPLACE FUNCTION ${ns}.rita_guard_attendance_transition() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            IF (OLD.status = 'aguardando_triagem' AND (NEW.status = 'cancelado'
                OR (NEW.status = 'em_triagem' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id))))
                OR (OLD.status = 'em_triagem' AND NEW.status = 'aguardando_consulta' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id AND finalized_at IS NOT NULL))
                ${withConsultations ? `OR (OLD.status = 'aguardando_consulta' AND NEW.status = 'em_consulta'
                    AND EXISTS (SELECT 1 FROM ${ns}.consultations WHERE attendance_id = OLD.id)
                    AND EXISTS (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id
                        AND finalized_at IS NOT NULL AND destination = 'sala_espera' AND risk_classification <> 'vermelho'))` : ''} THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Transição de atendimento indisponível.' USING ERRCODE = '23514';
        END; $fn$;`;
}

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = roles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para consultas.');
    const role = context.quoteIdentifier(application);
    const ns = context.quoteIdentifier(schema);
    await sequelize.transaction(async transaction => {
        await sequelize.query(`
            CREATE TABLE ${ns}.consultations (
                id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
                attendance_id UUID NOT NULL UNIQUE REFERENCES ${ns}.attendances (id) ON DELETE RESTRICT,
                started_by UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                started_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
                ${columns.map(column => `${column} ${fields[column]}`).join(',\n                ')},
                CHECK (created_at = started_at AND updated_at >= created_at),
                UNIQUE (id, attendance_id, started_by)
            );
            REVOKE ALL ON TABLE ${ns}.consultations FROM PUBLIC, ${role};
            GRANT SELECT (id, attendance_id, started_by, started_at, updated_at, version, ${columns.join(', ')}),
                INSERT (attendance_id, started_by), UPDATE (${columns.join(', ')})
                ON TABLE ${ns}.consultations TO ${role};

            ${attendanceGuard(ns, true)}

            CREATE FUNCTION ${ns}.rita_check_consultation_attendance() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM ${ns}.attendances a JOIN ${ns}.triages t ON t.attendance_id = a.id
                    WHERE a.id = NEW.attendance_id AND a.status = 'em_consulta'
                        AND t.finalized_at IS NOT NULL AND t.destination = 'sala_espera'
                        AND t.risk_classification <> 'vermelho' AND t.finalized_at <= NEW.started_at
                ) THEN
                    RAISE EXCEPTION 'A ficha requer uma triagem concluída e um atendimento em consulta.' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END; $fn$;
            CREATE CONSTRAINT TRIGGER consultations_check_attendance AFTER INSERT ON ${ns}.consultations
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_check_consultation_attendance();

            CREATE FUNCTION ${ns}.rita_guard_consultation_update() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM ${ns}.attendances WHERE id = OLD.attendance_id AND status = 'em_consulta') THEN
                    RAISE EXCEPTION 'Registro médico indisponível para alterações.' USING ERRCODE = '23514';
                END IF;
                NEW.version := OLD.version + 1;
                NEW.updated_at := GREATEST(statement_timestamp(), OLD.updated_at);
                RETURN NEW;
            END; $fn$;
            CREATE TRIGGER consultations_guard_update BEFORE UPDATE ON ${ns}.consultations
                FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_guard_consultation_update();
            REVOKE ALL ON FUNCTION ${ns}.rita_guard_consultation_update(), ${ns}.rita_check_consultation_attendance()
                FROM PUBLIC, ${role};

            CREATE TABLE ${ns}.consultation_events (
                id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
                consultation_id UUID NOT NULL,
                attendance_id UUID NOT NULL,
                actor_id UUID NOT NULL,
                operation VARCHAR(20) NOT NULL,
                changed_fields TEXT[] NOT NULL CHECK (array_position(changed_fields, NULL) IS NULL),
                previous_status VARCHAR(24),
                next_status VARCHAR(24),
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                FOREIGN KEY (consultation_id, attendance_id, actor_id)
                    REFERENCES ${ns}.consultations (id, attendance_id, started_by) ON DELETE RESTRICT,
                CHECK (
                    (operation = 'consultation_started' AND changed_fields = ARRAY['started_by','started_at']
                        AND previous_status IS NOT DISTINCT FROM 'aguardando_consulta'
                        AND next_status IS NOT DISTINCT FROM 'em_consulta')
                    OR (operation = 'consultation_updated' AND num_nonnulls(previous_status, next_status) = 0
                        AND cardinality(changed_fields) > 0 AND changed_fields <@ ARRAY[${columns.map(column => `'${column}'`).join(', ')}])
                )
            );
            CREATE INDEX consultation_events_history_idx ON ${ns}.consultation_events (consultation_id, occurred_at);
            CREATE UNIQUE INDEX consultation_events_one_start ON ${ns}.consultation_events (consultation_id)
                WHERE operation = 'consultation_started';
            REVOKE ALL ON TABLE ${ns}.consultation_events FROM PUBLIC, ${role};
            GRANT INSERT (consultation_id, attendance_id, actor_id, operation, changed_fields, previous_status, next_status)
                ON TABLE ${ns}.consultation_events TO ${role};
        `, { transaction });
        const unexpected = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE c.oid IN ($record::regclass, $events::regclass) AND acl.grantee <> c.relowner
            UNION ALL
            SELECT 1 WHERE pg_catalog.has_table_privilege($role::name, $record,
                    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                OR pg_catalog.has_table_privilege($role::name, $events,
                    'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                OR pg_catalog.has_any_column_privilege($role::name, $events, 'SELECT, UPDATE, REFERENCES')
        `, { bind: { record: ns + '.consultations', events: ns + '.consultation_events', role: application },
            type: QueryTypes.SELECT, transaction });
        if (unexpected.length) throw new Error('Privilégios padrão indevidos nas tabelas de consultas.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.attendances, ${ns}.consultations, ${ns}.consultation_events IN ACCESS EXCLUSIVE MODE;
        DO $fn$ BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.consultations)
                OR EXISTS (SELECT 1 FROM ${ns}.consultation_events)
                OR EXISTS (SELECT 1 FROM ${ns}.attendances WHERE status = 'em_consulta') THEN
                RAISE EXCEPTION 'Reversão recusada para preservar os registros médicos.' USING ERRCODE = '23514';
            END IF;
        END; $fn$;
        ${attendanceGuard(ns, false)}
        DROP TABLE ${ns}.consultation_events RESTRICT;
        DROP TABLE ${ns}.consultations RESTRICT;
        DROP FUNCTION ${ns}.rita_guard_consultation_update(), ${ns}.rita_check_consultation_attendance();
    `, { transaction }));
}

module.exports = { up, down };
