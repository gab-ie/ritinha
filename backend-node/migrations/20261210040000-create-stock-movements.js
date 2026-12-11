const roles = new Map([['rita_dev', 'rita_dev_app'], ['rita_test', 'rita_test_app']]);

async function up({ context }, schema = 'public') {
    const db = context.sequelize;
    const application = roles.get(db.getDatabaseName());
    if (!application) throw new Error('Banco sem papel de aplicação definido para movimentações.');
    const ns = context.quoteIdentifier(schema);
    const role = context.quoteIdentifier(application);
    await db.transaction(async transaction => {
        await db.query(`
        CREATE TABLE ${ns}.stock_locations (
            id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
            code TEXT NOT NULL UNIQUE,
            name VARCHAR(100) NOT NULL UNIQUE
        );
        INSERT INTO ${ns}.stock_locations (code, name) VALUES
            ('principal', 'Estoque principal'), ('apoio', 'Estoque de apoio');

        CREATE TABLE ${ns}.stock_lots (
            id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
            item_id UUID NOT NULL REFERENCES ${ns}.stock_items (id) ON DELETE RESTRICT,
            lot_number VARCHAR(80) CHECK (lot_number <> '' AND lot_number = btrim(lot_number)
                AND lot_number !~ '[[:cntrl:]]'),
            expires_on DATE CHECK (expires_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
            created_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
            UNIQUE (item_id, id)
        );
        CREATE UNIQUE INDEX stock_lots_number_idx ON ${ns}.stock_lots (item_id, lot_number) WHERE lot_number IS NOT NULL;
        CREATE UNIQUE INDEX stock_lots_unnumbered_idx ON ${ns}.stock_lots (item_id, expires_on)
            NULLS NOT DISTINCT WHERE lot_number IS NULL;

        CREATE TABLE ${ns}.stock_movements (
            id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
            item_id UUID NOT NULL,
            lot_id UUID NOT NULL,
            actor_id UUID NOT NULL REFERENCES ${ns}.users (id) ON DELETE RESTRICT,
            supplier_id UUID REFERENCES ${ns}.suppliers (id) ON DELETE RESTRICT,
            origin_id UUID REFERENCES ${ns}.stock_locations (id) ON DELETE RESTRICT,
            destination_id UUID REFERENCES ${ns}.stock_locations (id) ON DELETE RESTRICT,
            kind TEXT NOT NULL CHECK (kind IN ('entrada', 'saida', 'transferencia')),
            quantity NUMERIC NOT NULL CHECK (quantity > 0 AND quantity < 1000000000 AND scale(quantity) <= 3),
            unit TEXT NOT NULL CHECK (unit IN ('un','cx','pct','fr','amp','kg','g','l','ml','m')
                AND (unit NOT IN ('un','cx','pct','fr','amp') OR quantity = trunc(quantity))),
            exit_reason TEXT CHECK (exit_reason IN ('consumo', 'perda', 'avaria', 'vencimento')),
            consumer_sector TEXT CHECK (consumer_sector IN ('recepcao','enfermagem','medico','admin')),
            reference VARCHAR(100) CHECK (reference <> '' AND reference = btrim(reference) AND reference !~ '[[:cntrl:]]'),
            note VARCHAR(500) CHECK (note <> '' AND note = btrim(note) AND note !~ '[[:cntrl:]]'),
            recorded_at TIMESTAMPTZ NOT NULL,
            request_key UUID NOT NULL,
            request_digest VARCHAR(64) NOT NULL CHECK (request_digest COLLATE "C" ~ '^[a-f0-9]{64}$'),
            UNIQUE (actor_id, request_key),
            FOREIGN KEY (item_id, lot_id) REFERENCES ${ns}.stock_lots (item_id, id) ON DELETE RESTRICT,
            CHECK (
                (kind = 'entrada' AND supplier_id IS NOT NULL AND destination_id IS NOT NULL AND origin_id IS NULL
                    AND exit_reason IS NULL AND consumer_sector IS NULL) OR
                (kind = 'transferencia' AND supplier_id IS NULL AND origin_id IS NOT NULL AND destination_id IS NOT NULL
                    AND origin_id <> destination_id AND exit_reason IS NULL AND consumer_sector IS NULL) OR
                (kind = 'saida' AND supplier_id IS NULL AND origin_id IS NOT NULL AND destination_id IS NULL
                    AND exit_reason IS NOT NULL AND (
                        (exit_reason = 'consumo' AND consumer_sector IS NOT NULL) OR
                        (exit_reason <> 'consumo' AND consumer_sector IS NULL AND note IS NOT NULL)
                    ))
            )
        );
        CREATE INDEX stock_movements_history_idx ON ${ns}.stock_movements (recorded_at DESC, id DESC);
        CREATE INDEX stock_movements_item_lot_idx ON ${ns}.stock_movements (item_id, lot_id);
        CREATE INDEX stock_movements_supplier_idx ON ${ns}.stock_movements (supplier_id) WHERE supplier_id IS NOT NULL;

        CREATE TABLE ${ns}.stock_movement_events (
            movement_id UUID PRIMARY KEY REFERENCES ${ns}.stock_movements (id) ON DELETE RESTRICT
        );

        CREATE VIEW ${ns}.stock_positions WITH (security_invoker = true) AS
            WITH legs AS (
                SELECT item_id, lot_id, destination_id AS location_id, quantity
                FROM ${ns}.stock_movements WHERE destination_id IS NOT NULL
                UNION ALL
                SELECT item_id, lot_id, origin_id, -quantity
                FROM ${ns}.stock_movements WHERE origin_id IS NOT NULL
            )
            SELECT legs.item_id, legs.lot_id, legs.location_id, sum(legs.quantity) AS physical,
                   CASE WHEN lot.expires_on < (statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date
                        THEN 0 ELSE sum(legs.quantity) END AS available
            FROM legs JOIN ${ns}.stock_lots lot ON lot.id = legs.lot_id
            GROUP BY legs.item_id, legs.lot_id, legs.location_id, lot.expires_on;

        CREATE FUNCTION ${ns}.rita_check_stock_movement() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $guard$
        DECLARE
            item_unit text;
            item_status text;
            lot_control text;
            supplier_status text;
            lot_number text;
            expiry date;
            operational_day date;
            physical numeric;
        BEGIN
            -- Depois de esperar o item, a leitura do saldo precisa enxergar a confirmação concorrente.
            IF current_setting('transaction_isolation') <> 'read committed' THEN
                RAISE EXCEPTION USING ERRCODE = '25001', MESSAGE = 'Movimentações exigem READ COMMITTED';
            END IF;
            SELECT unidade, situacao, controle_lote_validade INTO item_unit, item_status, lot_control
            FROM ${ns}.stock_items WHERE id = NEW.item_id FOR UPDATE;
            IF item_status IS DISTINCT FROM 'ativo' THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_item_inactive', MESSAGE = 'Item indisponível';
            END IF;
            IF NEW.unit IS DISTINCT FROM item_unit THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_unit_conflict', MESSAGE = 'Unidade divergente';
            END IF;
            IF NEW.supplier_id IS NOT NULL THEN
                SELECT situacao INTO supplier_status FROM ${ns}.suppliers WHERE id = NEW.supplier_id FOR UPDATE;
                IF supplier_status IS DISTINCT FROM 'ativo' THEN
                    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_supplier_inactive', MESSAGE = 'Fornecedor indisponível';
                END IF;
            END IF;
            SELECT lot.lot_number, lot.expires_on INTO lot_number, expiry
            FROM ${ns}.stock_lots lot WHERE lot.item_id = NEW.item_id AND lot.id = NEW.lot_id;
            IF NOT FOUND OR (lot_number IS NOT NULL) <> (lot_control IN ('lote','lote_validade'))
                OR (expiry IS NOT NULL) <> (lot_control IN ('validade','lote_validade')) THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_lot_control', MESSAGE = 'Controle incompatível';
            END IF;

            NEW.recorded_at := clock_timestamp();
            operational_day := (NEW.recorded_at AT TIME ZONE 'America/Sao_Paulo')::date;
            IF expiry < operational_day AND (NEW.kind <> 'saida' OR NEW.exit_reason = 'consumo') THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_lot_expired', MESSAGE = 'Lote vencido';
            END IF;
            IF NEW.exit_reason = 'vencimento' AND (expiry IS NULL OR expiry >= operational_day) THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_lot_not_expired', MESSAGE = 'Lote sem vencimento';
            END IF;
            IF NEW.origin_id IS NOT NULL THEN
                SELECT p.physical INTO physical FROM ${ns}.stock_positions p
                WHERE p.item_id = NEW.item_id AND p.lot_id = NEW.lot_id AND p.location_id = NEW.origin_id;
                IF coalesce(physical, 0) < NEW.quantity THEN
                    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_insufficient', MESSAGE = 'Saldo insuficiente';
                END IF;
            END IF;
            RETURN NEW;
        END;
        $guard$;
        CREATE TRIGGER stock_movement_guard BEFORE INSERT ON ${ns}.stock_movements
            FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_check_stock_movement();

        CREATE FUNCTION ${ns}.rita_audit_stock_movement() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $audit$
        BEGIN
            INSERT INTO ${ns}.stock_movement_events (movement_id) VALUES (NEW.id);
            RETURN NULL;
        END;
        $audit$;
        CREATE TRIGGER stock_movement_audit AFTER INSERT ON ${ns}.stock_movements
            FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_audit_stock_movement();

        CREATE FUNCTION ${ns}.rita_guard_stock_item() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $catalog$
        BEGIN
            IF current_setting('transaction_isolation') <> 'read committed' THEN
                RAISE EXCEPTION USING ERRCODE = '25001', MESSAGE = 'A edição do controle de estoque exige READ COMMITTED';
            END IF;
            IF (NEW.unidade IS DISTINCT FROM OLD.unidade OR
                NEW.controle_lote_validade IS DISTINCT FROM OLD.controle_lote_validade)
                AND EXISTS (SELECT 1 FROM ${ns}.stock_movements WHERE item_id = OLD.id) THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_item_history', MESSAGE = 'Item com histórico';
            END IF;
            IF NEW.situacao = 'inativo' AND OLD.situacao <> 'inativo' AND EXISTS (
                SELECT 1 FROM ${ns}.stock_positions WHERE item_id = OLD.id AND physical > 0
            ) THEN
                RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'stock_item_has_balance', MESSAGE = 'Item com saldo';
            END IF;
            RETURN NEW;
        END;
        $catalog$;
        CREATE TRIGGER stock_item_movement_guard BEFORE UPDATE OF unidade, controle_lote_validade, situacao ON ${ns}.stock_items
            FOR EACH ROW EXECUTE FUNCTION ${ns}.rita_guard_stock_item();

        REVOKE ALL ON ${ns}.stock_locations, ${ns}.stock_lots, ${ns}.stock_movements, ${ns}.stock_movement_events,
            ${ns}.stock_positions FROM PUBLIC, ${role};
        REVOKE ALL ON FUNCTION ${ns}.rita_check_stock_movement(), ${ns}.rita_audit_stock_movement(), ${ns}.rita_guard_stock_item()
            FROM PUBLIC, ${role};
        GRANT SELECT ON ${ns}.stock_locations, ${ns}.stock_lots, ${ns}.stock_movements, ${ns}.stock_positions TO ${role};
        GRANT INSERT (item_id, lot_number, expires_on) ON ${ns}.stock_lots TO ${role};
        GRANT INSERT (item_id, lot_id, actor_id, supplier_id, origin_id, destination_id, kind, quantity,
            unit, exit_reason, consumer_sector, reference, note, request_key, request_digest) ON ${ns}.stock_movements TO ${role};
        GRANT INSERT (movement_id) ON ${ns}.stock_movement_events TO ${role};
        `, { transaction });
        const [access] = await db.query(`
            SELECT EXISTS (
                SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace,
                    pg_catalog.aclexplode(c.relacl) acl
                WHERE n.nspname = $schema AND c.relname IN (
                    'stock_locations','stock_lots','stock_movements','stock_movement_events','stock_positions'
                ) AND acl.grantee NOT IN (c.relowner, $app::regrole)
            ) OR has_any_column_privilege($app::name, $audit, 'SELECT, UPDATE')
              OR has_table_privilege($app::name, $audit, 'DELETE, TRUNCATE') AS unexpected
        `, { bind: { schema, app: application, audit: `${ns}.stock_movement_events` }, type: 'SELECT', transaction });
        if (access.unexpected) throw new Error('Privilégios indevidos nos registros de estoque.');
    });
}

async function down({ context }, schema = 'public') {
    const ns = context.quoteIdentifier(schema);
    await context.sequelize.transaction(transaction => context.sequelize.query(`
        LOCK TABLE ${ns}.stock_items, ${ns}.stock_locations, ${ns}.stock_lots, ${ns}.stock_movements, ${ns}.stock_movement_events
            IN ACCESS EXCLUSIVE MODE;
        DO $guard$
        BEGIN
            IF EXISTS (SELECT 1 FROM ${ns}.stock_lots) OR EXISTS (SELECT 1 FROM ${ns}.stock_movements)
                OR EXISTS (SELECT 1 FROM ${ns}.stock_locations WHERE code NOT IN ('principal', 'apoio')) THEN
                RAISE EXCEPTION 'Reversão bloqueada. Existem lotes, movimentos ou localizações cadastradas.';
            END IF;
        END;
        $guard$;
        DROP TRIGGER stock_item_movement_guard ON ${ns}.stock_items;
        DROP VIEW ${ns}.stock_positions RESTRICT;
        DROP TABLE ${ns}.stock_movement_events, ${ns}.stock_movements, ${ns}.stock_lots, ${ns}.stock_locations RESTRICT;
        DROP FUNCTION ${ns}.rita_check_stock_movement(), ${ns}.rita_audit_stock_movement(), ${ns}.rita_guard_stock_item() RESTRICT;
    `, { transaction }));
}

module.exports = { up, down };
