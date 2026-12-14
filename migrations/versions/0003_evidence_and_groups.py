"""Add UTR and reversal evidence, statement file formats, and grouped (split/batch) links."""

from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

CATEGORIES = ("'missing_settlement','duplicate_settlement','amount_mismatch','late_settlement',"
              "'reference_mismatch','ambiguous_match','unexpected_settlement','data_quality'")
NEW_CATEGORIES = CATEGORIES + ",'split_settlement','reversed_payment'"


def upgrade():
    op.execute("ALTER TABLE canonical ADD COLUMN utr text CHECK (utr ~ '^[0-9]{12}$')")
    op.execute("""ALTER TABLE canonical ADD COLUMN entry_type text NOT NULL DEFAULT 'payment'
                  CHECK (entry_type IN ('payment','reversal'))""")
    op.execute("ALTER TABLE canonical ADD CONSTRAINT ledger_is_payment CHECK (kind='settlement' OR entry_type='payment')")
    op.execute("CREATE INDEX canonical_utr ON canonical (utr) WHERE utr IS NOT NULL")

    op.execute("""ALTER TABLE input_files ADD COLUMN file_format text NOT NULL DEFAULT 'csv'
                  CHECK (file_format IN ('csv','mt940','camt053'))""")
    op.execute("ALTER TABLE input_files ADD COLUMN declaration jsonb NOT NULL DEFAULT '{}'::jsonb")
    op.execute("ALTER TABLE input_files DROP CONSTRAINT input_files_source_kind_schema_version_date_format_sha256_key")
    op.execute("""ALTER TABLE input_files ADD CONSTRAINT input_files_identity
                  UNIQUE (source, kind, schema_version, date_format, sha256, file_format, declaration)""")

    # A split payment links one ledger row to several settlements; a batch payout links several
    # ledger rows to one settlement. Each row still belongs to at most one link group per result.
    op.execute("ALTER TABLE matches DROP CONSTRAINT matches_pkey")
    op.execute("ALTER TABLE matches DROP CONSTRAINT matches_result_id_settlement_id_key")
    op.execute("ALTER TABLE matches ADD PRIMARY KEY (result_id, ledger_id, settlement_id)")
    op.execute("ALTER TABLE matches DROP CONSTRAINT matches_method_check")
    op.execute("""ALTER TABLE matches ADD CONSTRAINT matches_method_check
                  CHECK (method IN ('exact','diagnostic','fuzzy','utr','split','batch'))""")

    op.execute("ALTER TABLE exceptions DROP CONSTRAINT exceptions_category_check")
    op.execute(f"ALTER TABLE exceptions ADD CONSTRAINT exceptions_category_check CHECK (category IN ({NEW_CATEGORIES}))")


def downgrade():
    op.execute("ALTER TABLE exceptions DROP CONSTRAINT exceptions_category_check")
    op.execute(f"ALTER TABLE exceptions ADD CONSTRAINT exceptions_category_check CHECK (category IN ({CATEGORIES}))")
    op.execute("ALTER TABLE matches DROP CONSTRAINT matches_method_check")
    op.execute("ALTER TABLE matches ADD CONSTRAINT matches_method_check CHECK (method IN ('exact','diagnostic','fuzzy'))")
    op.execute("ALTER TABLE matches DROP CONSTRAINT matches_pkey")
    op.execute("ALTER TABLE matches ADD PRIMARY KEY (result_id, ledger_id)")
    op.execute("ALTER TABLE matches ADD CONSTRAINT matches_result_id_settlement_id_key UNIQUE (result_id, settlement_id)")
    op.execute("ALTER TABLE input_files DROP CONSTRAINT input_files_identity")
    op.execute("""ALTER TABLE input_files ADD CONSTRAINT input_files_source_kind_schema_version_date_format_sha256_key
                  UNIQUE (source, kind, schema_version, date_format, sha256)""")
    op.execute("ALTER TABLE input_files DROP COLUMN declaration, DROP COLUMN file_format")
    op.execute("DROP INDEX canonical_utr")
    op.execute("ALTER TABLE canonical DROP CONSTRAINT ledger_is_payment")
    op.execute("ALTER TABLE canonical DROP COLUMN entry_type, DROP COLUMN utr")
