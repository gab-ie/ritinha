async function up({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction((transaction) => context.sequelize.query(`
        ALTER TABLE ${ns}.users ADD COLUMN access_revision BIGINT NOT NULL DEFAULT 0;
        CREATE FUNCTION ${ns}.rita_update_user_access_revision() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $function$
        BEGIN
            IF (NEW.role, NEW.is_active, NEW.disabled_at, NEW.password_hash, NEW.email, NEW.username)
                IS DISTINCT FROM (OLD.role, OLD.is_active, OLD.disabled_at, OLD.password_hash, OLD.email, OLD.username) THEN
                NEW.access_revision := OLD.access_revision + 1;
            END IF;
            RETURN NEW;
        END;
        $function$;
        CREATE TRIGGER users_update_access_revision BEFORE UPDATE OF role, is_active, disabled_at, password_hash, email, username
            ON ${ns}.users FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_update_user_access_revision();
        REVOKE ALL ON FUNCTION ${ns}.rita_update_user_access_revision() FROM PUBLIC;
        ALTER TABLE ${ns}.user_admin_events
            DROP CONSTRAINT user_admin_events_operation_check,
            ADD CONSTRAINT user_admin_events_operation_check CHECK (operation IN (
                'user_created', 'user_updated', 'user_role_changed', 'user_disabled',
                'user_activation_reopened', 'user_activated'
            ));
    `, { transaction }));
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    // A restrição anterior recusa a reversão se já houver eventos de acesso.
    await context.sequelize.transaction((transaction) => context.sequelize.query(`
        ALTER TABLE ${ns}.user_admin_events
            DROP CONSTRAINT user_admin_events_operation_check,
            ADD CONSTRAINT user_admin_events_operation_check CHECK (operation IN ('user_created', 'user_updated'));
        DROP TRIGGER users_update_access_revision ON ${ns}.users;
        DROP FUNCTION ${ns}.rita_update_user_access_revision() RESTRICT;
        ALTER TABLE ${ns}.users DROP COLUMN access_revision;
    `, { transaction }));
}

module.exports = { up, down };
