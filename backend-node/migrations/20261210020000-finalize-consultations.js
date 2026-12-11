const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);
const originalFields = [
    'reason', 'present_illness', 'reported_symptoms', 'personal_history', 'family_history', 'current_medications',
    'allergies', 'physical_exam', 'clinical_findings', 'exam_results', 'identified_problems', 'diagnostic_hypotheses',
    'diagnosis', 'icd10_code', 'management', 'requested_exams', 'instructions', 'follow_up_interval', 'follow_up_date',
    'follow_up_service', 'follow_up_notes'
];
const certificateFields = ['certificate_from', 'certificate_to'];

function attendanceGuard(ns, closing) {
    return `CREATE OR REPLACE FUNCTION ${ns}.rita_guard_attendance_transition() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            ${closing ? `IF OLD.status = 'em_consulta' AND NEW.status = 'finalizado' THEN
                SELECT finalized_at INTO NEW.finalized_at FROM ${ns}.consultations WHERE attendance_id = OLD.id;
                IF NEW.finalized_at IS NOT NULL THEN
                    RETURN NEW;
                END IF;
            END IF;` : ''}
            IF (OLD.status = 'aguardando_triagem' AND (NEW.status = 'cancelado'
                OR (NEW.status = 'em_triagem' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id))))
                OR (OLD.status = 'em_triagem' AND NEW.status = 'aguardando_consulta' AND EXISTS
                    (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id AND finalized_at IS NOT NULL))
                OR (OLD.status = 'aguardando_consulta' AND NEW.status = 'em_consulta'
                    AND EXISTS (SELECT 1 FROM ${ns}.consultations WHERE attendance_id = OLD.id)
                    AND EXISTS (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id
                        AND finalized_at IS NOT NULL AND destination = 'sala_espera' AND risk_classification <> 'vermelho'))
            THEN
                RETURN NEW;
            END IF;
            RAISE EXCEPTION 'Transição de atendimento indisponível.' USING ERRCODE = '23514';
        END; $fn$;`;
}

function consultationGuard(ns, closing) {
    return `CREATE OR REPLACE FUNCTION ${ns}.rita_guard_consultation_update() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            IF ${closing ? 'OLD.finalized_at IS NOT NULL OR ' : ''}NOT EXISTS (
                SELECT 1 FROM ${ns}.attendances WHERE id = OLD.attendance_id AND status = 'em_consulta'
            ) THEN
                RAISE EXCEPTION 'Registro médico indisponível para alterações.' USING ERRCODE = '23514';
            END IF;
            NEW.version := OLD.version + 1;
            NEW.updated_at := GREATEST(statement_timestamp(), OLD.updated_at);
            ${closing ? `
            IF NEW.finalized_by IS NOT NULL THEN
                IF (${[...originalFields, ...certificateFields].map(field => 'NEW.' + field).join(', ')})
                    IS DISTINCT FROM (${[...originalFields, ...certificateFields].map(field => 'OLD.' + field).join(', ')}) THEN
                    RAISE EXCEPTION 'Salve os dados antes de finalizar a consulta.' USING ERRCODE = '23514';
                END IF;
                NEW.finalized_at := NEW.updated_at;
            END IF;
            IF NEW.requested_exams IS NULL THEN
                NEW.exam_requested_at := NULL;
            ELSIF NEW.requested_exams IS DISTINCT FROM OLD.requested_exams THEN
                NEW.exam_requested_at := COALESCE(OLD.exam_requested_at, NEW.updated_at);
            END IF;
            IF NEW.certificate_from IS NULL THEN
                NEW.certificate_recorded_at := NULL;
            ELSE
                NEW.certificate_recorded_at := COALESCE(OLD.certificate_recorded_at, NEW.updated_at);
            END IF;` : ''}
            RETURN NEW;
        END; $fn$;`;
}

function eventConstraint(ns, closing) {
    const fields = closing ? [...originalFields, ...certificateFields] : originalFields;
    return `ALTER TABLE ${ns}.consultation_events DROP CONSTRAINT consultation_events_check,
        ALTER COLUMN operation TYPE VARCHAR(${closing ? 24 : 20}),
        ADD CONSTRAINT consultation_events_check CHECK (
            (operation = 'consultation_started' AND changed_fields = ARRAY['started_by','started_at']
                AND previous_status IS NOT DISTINCT FROM 'aguardando_consulta'
                AND next_status IS NOT DISTINCT FROM 'em_consulta')
            OR (operation = 'consultation_updated' AND num_nonnulls(previous_status, next_status) = 0
                AND cardinality(changed_fields) > 0 AND changed_fields <@ ARRAY[${fields.map(field => `'${field}'`).join(', ')}])
            ${closing ? `OR (operation = 'consultation_finalized' AND changed_fields = ARRAY['finalized_by','finalized_at']
                AND previous_status IS NOT DISTINCT FROM 'em_consulta'
                AND next_status IS NOT DISTINCT FROM 'finalizado')` : ''}
        );`;
}

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const app = roles.get(sequelize.getDatabaseName());
    if (!app) throw new Error('Banco sem papel de aplicação definido para o encerramento de consultas.');
    const role = context.quoteIdentifier(app);
    const ns = context.quoteIdentifier(schema);
    await sequelize.transaction(transaction => sequelize.query(`
        ALTER TABLE ${ns}.consultations
            ADD COLUMN finalized_by UUID REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
            ADD COLUMN finalized_at TIMESTAMPTZ,
            ADD COLUMN exam_requested_at TIMESTAMPTZ,
            ADD COLUMN certificate_from DATE,
            ADD COLUMN certificate_to DATE,
            ADD COLUMN certificate_recorded_at TIMESTAMPTZ,
            ADD CONSTRAINT consultations_finalization_check CHECK (
                num_nonnulls(finalized_by, finalized_at) = 0 OR
                (finalized_by IS NOT DISTINCT FROM started_by AND finalized_at IS NOT NULL AND finalized_at >= started_at
                    AND COALESCE(reason ~ '[^[:space:]]', false) AND COALESCE(management ~ '[^[:space:]]', false))
            ),
            ADD CONSTRAINT consultations_exam_check CHECK (
                exam_requested_at IS NULL OR (requested_exams IS NOT NULL AND exam_requested_at >= started_at)
            ),
            ADD CONSTRAINT consultations_certificate_check CHECK (
                num_nonnulls(certificate_from, certificate_to, certificate_recorded_at) = 0 OR
                (num_nonnulls(certificate_from, certificate_to, certificate_recorded_at) = 3
                    AND certificate_from BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
                    AND certificate_to BETWEEN certificate_from AND DATE '9999-12-31'
                    AND certificate_recorded_at >= started_at)
            );
        ALTER TABLE ${ns}.attendances ADD COLUMN finalized_at TIMESTAMPTZ,
            ADD CONSTRAINT attendances_finalized_at_check CHECK (
                finalized_at IS NULL OR (status = 'finalizado' AND finalized_at >= arrived_at));
        GRANT SELECT (finalized_by, finalized_at, exam_requested_at, certificate_from, certificate_to, certificate_recorded_at),
            UPDATE (finalized_by, certificate_from, certificate_to) ON TABLE ${ns}.consultations TO ${role};
        ${consultationGuard(ns, true)}
        ${attendanceGuard(ns, true)}
        ${eventConstraint(ns, true)}

        CREATE FUNCTION ${ns}.rita_check_consultation_finalization() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM ${ns}.attendances
                WHERE id = NEW.attendance_id AND status = 'finalizado' AND finalized_at = NEW.finalized_at) THEN
                RAISE EXCEPTION 'A conclusão requer o encerramento do atendimento.' USING ERRCODE = '23514';
            END IF;
            RETURN NULL;
        END; $fn$;
        CREATE CONSTRAINT TRIGGER consultations_check_finalization AFTER UPDATE ON ${ns}.consultations
            DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.finalized_at IS NOT NULL)
            EXECUTE FUNCTION ${ns}.rita_check_consultation_finalization();
        REVOKE ALL ON FUNCTION ${ns}.rita_check_consultation_finalization() FROM PUBLIC, ${role};
        CREATE UNIQUE INDEX consultation_events_one_finalization ON ${ns}.consultation_events (consultation_id)
            WHERE operation = 'consultation_finalized';
        CREATE INDEX consultations_history_idx ON ${ns}.consultations (started_by, finalized_at DESC, id DESC)
            WHERE finalized_at IS NOT NULL;
        CREATE INDEX consultations_finalized_at_idx ON ${ns}.consultations (finalized_at) WHERE finalized_at IS NOT NULL;
    `, { transaction }));
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.attendances, ${ns}.consultations, ${ns}.consultation_events IN ACCESS EXCLUSIVE MODE;
        DO $fn$ BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.consultations WHERE num_nonnulls(finalized_at, exam_requested_at, certificate_from) > 0)
                OR EXISTS (SELECT 1 FROM ${ns}.attendances WHERE finalized_at IS NOT NULL)
                OR EXISTS (SELECT 1 FROM ${ns}.consultation_events WHERE operation = 'consultation_finalized'
                    OR changed_fields && ARRAY['certificate_from','certificate_to']) THEN
                RAISE EXCEPTION 'Reversão recusada para preservar registros médicos.' USING ERRCODE = '23514';
            END IF;
        END; $fn$;
        DROP INDEX ${ns}.consultation_events_one_finalization, ${ns}.consultations_history_idx, ${ns}.consultations_finalized_at_idx;
        DROP TRIGGER consultations_check_finalization ON ${ns}.consultations;
        DROP FUNCTION ${ns}.rita_check_consultation_finalization();
        ${consultationGuard(ns, false)}
        ${attendanceGuard(ns, false)}
        ${eventConstraint(ns, false)}
        ALTER TABLE ${ns}.attendances DROP COLUMN finalized_at;
        ALTER TABLE ${ns}.consultations DROP COLUMN finalized_by, DROP COLUMN finalized_at, DROP COLUMN exam_requested_at,
            DROP COLUMN certificate_from, DROP COLUMN certificate_to, DROP COLUMN certificate_recorded_at;
    `, { transaction }));
}

module.exports = { up, down };
