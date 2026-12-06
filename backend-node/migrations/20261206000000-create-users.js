const { QueryTypes } = require('sequelize');

const applicationRoles = new Map([
    ['rita_dev', 'rita_dev_app'],
    ['rita_test', 'rita_test_app']
]);

async function up({ context }, schema = 'public') {
    const { sequelize } = context;
    const application = applicationRoles.get(sequelize.getDatabaseName());
    if (!application) {
        throw new Error('Banco sem papel de aplicação definido para a migration de usuários.');
    }
    const role = context.quoteIdentifier(application);
    const namespace = context.quoteIdentifier(schema);

    await sequelize.transaction(async (transaction) => {
        await sequelize.query(`
            CREATE TABLE ${namespace}.users (
                id UUID DEFAULT pg_catalog.gen_random_uuid() CONSTRAINT users_pkey PRIMARY KEY,
                full_name TEXT NOT NULL CONSTRAINT users_full_name_check CHECK (full_name ~ '[^[:space:]]'),
                email VARCHAR(254) NOT NULL CONSTRAINT users_email_key UNIQUE
                    CONSTRAINT users_email_check CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
                username VARCHAR(64) CONSTRAINT users_username_key UNIQUE
                    CONSTRAINT users_username_check CHECK (username <> '' AND position('@' in username) = 0),
                role TEXT NOT NULL CONSTRAINT users_role_check
                    CHECK (role IN ('recepcao', 'enfermagem', 'medico', 'admin')),
                is_active BOOLEAN NOT NULL DEFAULT false,
                password_hash TEXT CONSTRAINT users_password_hash_check CHECK (password_hash ~ '[^[:space:]]'),
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT users_active_password_check CHECK (NOT is_active OR password_hash IS NOT NULL)
            );

            CREATE FUNCTION ${namespace}.rita_normalize_user_identifiers() RETURNS trigger
            LANGUAGE plpgsql SET search_path = pg_catalog AS $function$
            BEGIN
                NEW.email := lower(regexp_replace(NEW.email, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
                NEW.username := lower(regexp_replace(NEW.username, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
                RETURN NEW;
            END;
            $function$;

            CREATE TRIGGER users_normalize_identifiers BEFORE INSERT OR UPDATE OF email, username
                ON ${namespace}.users FOR EACH ROW EXECUTE FUNCTION ${namespace}.rita_normalize_user_identifiers();

            REVOKE ALL ON FUNCTION ${namespace}.rita_normalize_user_identifiers() FROM PUBLIC, ${role};
            REVOKE ALL ON TABLE ${namespace}.users FROM PUBLIC, ${role};
            GRANT SELECT, INSERT, UPDATE ON TABLE ${namespace}.users TO ${role};
        `, { transaction });

        // Privilégios padrão locais podem ter concedido acesso a outros papéis na criação.
        const unexpectedGrants = await sequelize.query(`
            SELECT 1 FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) acl
            WHERE c.oid = pg_catalog.to_regclass($table)
              AND acl.grantee NOT IN (c.relowner, $app::regrole)
            LIMIT 1
        `, { bind: { table: `${namespace}.users`, app: application }, type: QueryTypes.SELECT, transaction });
        if (unexpectedGrants.length) {
            throw new Error('Os privilégios padrão concedem acesso a usuários fora do ambiente.');
        }
    });
}

async function down({ context }, schema = 'public') {
    const namespace = context.quoteIdentifier(schema);
    await context.sequelize.transaction((transaction) => context.sequelize.query(`
        DROP TABLE ${namespace}.users RESTRICT;
        DROP FUNCTION ${namespace}.rita_normalize_user_identifiers() RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
