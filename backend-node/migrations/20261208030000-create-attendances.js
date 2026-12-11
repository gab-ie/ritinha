const { QueryTypes } = require('sequelize');

const applicationRoles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = applicationRoles.get(sequelize.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para atendimentos.');
    const ns = context.quoteIdentifier(schema);
    const role = context.quoteIdentifier(application);
    const statuses = "'aguardando_triagem', 'em_triagem', 'aguardando_consulta', 'em_consulta', 'finalizado', 'cancelado'";

    await sequelize.transaction(async transaction => {
        await sequelize.query(`
            CREATE TABLE ${ns}.attendances (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                patient_id UUID NOT NULL REFERENCES ${ns}.patients (id) ON DELETE RESTRICT,
                registered_by UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                arrived_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                status VARCHAR(24) NOT NULL DEFAULT 'aguardando_triagem' CHECK (status IN (${statuses})),
                cancelled_at TIMESTAMPTZ,
                cancelled_by UUID REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                cancellation_reason VARCHAR(24),
                created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                CONSTRAINT attendances_cancellation_check CHECK (
                    (status <> 'cancelado' AND num_nonnulls(cancelled_at, cancelled_by, cancellation_reason) = 0)
                    OR (status = 'cancelado' AND num_nonnulls(cancelled_at, cancelled_by, cancellation_reason) = 3
                        AND cancelled_at >= arrived_at AND cancellation_reason IN ('desistencia', 'registro_indevido'))
                )
            );
            CREATE UNIQUE INDEX attendances_one_active_per_patient ON ${ns}.attendances (patient_id)
                WHERE status IN ('aguardando_triagem', 'em_triagem', 'aguardando_consulta', 'em_consulta');
            CREATE INDEX attendances_arrival_idx ON ${ns}.attendances (arrived_at DESC, id DESC);

            CREATE FUNCTION ${ns}.rita_guard_attendance_transition() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $function$
            BEGIN
                IF OLD.status <> 'aguardando_triagem' OR NEW.status <> 'cancelado' THEN
                    RAISE EXCEPTION 'Transição de atendimento indisponível.' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $function$;
            CREATE TRIGGER attendances_guard_transition BEFORE UPDATE ON ${ns}.attendances
                FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_guard_attendance_transition();
            REVOKE ALL ON FUNCTION ${ns}.rita_guard_attendance_transition() FROM PUBLIC, ${role};

            CREATE TABLE ${ns}.attendance_events (
                id UUID DEFAULT pg_catalog.gen_random_uuid() PRIMARY KEY,
                attendance_id UUID NOT NULL REFERENCES ${ns}.attendances (id) ON DELETE RESTRICT,
                actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
                operation VARCHAR(24) NOT NULL,
                previous_status VARCHAR(24) CHECK (previous_status IN (${statuses})),
                next_status VARCHAR(24) NOT NULL CHECK (next_status IN (${statuses})),
                occurred_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
                CONSTRAINT attendance_events_transition_check CHECK (
                    (operation = 'arrival_registered' AND previous_status IS NULL AND next_status = 'aguardando_triagem')
                    OR (operation = 'attendance_cancelled' AND previous_status IS NOT NULL
                        AND previous_status = 'aguardando_triagem' AND next_status = 'cancelado')
                )
            );
            CREATE INDEX attendance_events_attendance_idx ON ${ns}.attendance_events (attendance_id, occurred_at);

            REVOKE ALL ON TABLE ${ns}.attendances, ${ns}.attendance_events FROM PUBLIC, ${role};
            GRANT SELECT ON TABLE ${ns}.attendances TO ${role};
            GRANT INSERT (patient_id, registered_by), UPDATE (status, cancelled_at, cancelled_by, cancellation_reason, updated_at)
                ON TABLE ${ns}.attendances TO ${role};
            GRANT INSERT (attendance_id, actor_id, operation, previous_status, next_status) ON TABLE ${ns}.attendance_events TO ${role};
        `, { transaction });

        const unexpected = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE (c.oid = pg_catalog.to_regclass($attendance) AND acl.grantee NOT IN (c.relowner, $app::regrole))
                OR (c.oid = pg_catalog.to_regclass($events) AND acl.grantee <> c.relowner)
            UNION ALL
            SELECT 1 WHERE pg_catalog.has_table_privilege($app::name, $events,
                'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                OR pg_catalog.has_any_column_privilege($app::name, $events, 'SELECT, UPDATE, REFERENCES')
            LIMIT 1
        `, { bind: { attendance: `${ns}.attendances`, events: `${ns}.attendance_events`, app: application },
            type: QueryTypes.SELECT, transaction });
        if (unexpected.length) throw new Error('Privilégios padrão indevidos nas tabelas de atendimentos.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        DROP TABLE ${ns}.attendance_events RESTRICT;
        DROP TABLE ${ns}.attendances RESTRICT;
        DROP FUNCTION ${ns}.rita_guard_attendance_transition() RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
