const { QueryTypes } = require('sequelize');

const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);
const administrativeEvents = `
    (operation = 'arrival_registered' AND previous_status IS NULL AND next_status = 'aguardando_triagem')
    OR (operation = 'attendance_cancelled' AND previous_status IS NOT NULL
        AND previous_status = 'aguardando_triagem' AND next_status = 'cancelado')`;

function transition(ns, allowed) {
    return `CREATE OR REPLACE FUNCTION ${ns}.rita_guard_attendance_transition() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
        BEGIN
            IF OLD.status <> 'aguardando_triagem' OR NOT (${allowed}) THEN
                RAISE EXCEPTION 'Transição de atendimento indisponível.' USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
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
            CREATE TABLE ${ns}.triages (
                id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
                attendance_id UUID NOT NULL UNIQUE REFERENCES ${ns}.attendances (id) ON DELETE RESTRICT,
                started_by UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                started_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                CHECK (updated_at >= created_at)
            );
            REVOKE ALL ON TABLE ${ns}.triages FROM PUBLIC, ${role};
            GRANT SELECT (id, attendance_id, started_by, started_at), INSERT (attendance_id, started_by)
                ON TABLE ${ns}.triages TO ${role};

            ${transition(ns, `NEW.status = 'cancelado' OR (NEW.status = 'em_triagem' AND EXISTS
                (SELECT 1 FROM ${ns}.triages WHERE attendance_id = OLD.id))`)}

            CREATE FUNCTION ${ns}.rita_check_triage_attendance() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $fn$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM ${ns}.attendances WHERE id = NEW.attendance_id AND status = 'em_triagem') THEN
                    RAISE EXCEPTION 'A ficha requer um atendimento em triagem.' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END; $fn$;
            CREATE CONSTRAINT TRIGGER triages_check_attendance AFTER INSERT ON ${ns}.triages
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_check_triage_attendance();
            REVOKE ALL ON FUNCTION ${ns}.rita_check_triage_attendance() FROM PUBLIC, ${role};

            ALTER TABLE ${ns}.attendance_events DROP CONSTRAINT attendance_events_transition_check,
                ADD CONSTRAINT attendance_events_transition_check CHECK (${administrativeEvents}
                    OR (operation = 'triage_started' AND previous_status IS NOT NULL
                        AND previous_status = 'aguardando_triagem' AND next_status = 'em_triagem'));
        `, { transaction });
        const grants = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE c.oid = $table::regclass AND acl.grantee <> c.relowner
        `, { bind: { table: ns + '.triages' }, type: QueryTypes.SELECT, transaction });
        if (grants.length) throw new Error('Privilégios padrão indevidos na tabela de triagens.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.attendances, ${ns}.triages, ${ns}.attendance_events IN ACCESS EXCLUSIVE MODE;
        DO $fn$ BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.triages)
                OR EXISTS (SELECT 1 FROM ${ns}.attendance_events WHERE operation = 'triage_started')
                OR EXISTS (SELECT 1 FROM ${ns}.attendances WHERE status = 'em_triagem') THEN
                RAISE EXCEPTION 'Reversão recusada para preservar o histórico de triagem.' USING ERRCODE = '23514';
            END IF;
        END; $fn$;
        ALTER TABLE ${ns}.attendance_events DROP CONSTRAINT attendance_events_transition_check,
            ADD CONSTRAINT attendance_events_transition_check CHECK (${administrativeEvents});
        ${transition(ns, "NEW.status = 'cancelado'")}
        DROP TABLE ${ns}.triages RESTRICT;
        DROP FUNCTION ${ns}.rita_check_triage_attendance() RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
