import csv
from itertools import islice

from sqlalchemy import text

from .contracts import DATE_FORMATS, FIELDS, OPTIONAL, SCHEMA_VERSION, columns_valid, scope_id
from .db import event, json_text, operation, query
from .statements import FORMATS, StatementError, check_declaration, parse


class InvalidFile(ValueError):
    pass


def extract(path, kind):
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        reader = csv.reader(source, strict=True)
        header = next(reader, [])
        if not columns_valid(kind, header):
            raise InvalidFile("Header must contain each required column once and only known optional columns")
        for number, cells in enumerate(reader, 1):
            yield {"row": number, "payload": json_text({
                "cells": dict(zip(header, cells)),
                "extra": cells[len(header):],
            })}


def extract_statement(path, file_format, declaration):
    try:
        entries = parse(file_format, path.read_bytes(), declaration)
    except StatementError as exc:
        raise InvalidFile(str(exc)) from exc
    columns = FIELDS["settlement"] + OPTIONAL["settlement"]
    for number, entry in enumerate(entries, 1):
        yield {"row": number, "payload": json_text({"cells": {key: entry[key] for key in columns}, "extra": []})}


def ingest(db, storage, path, kind, source, date_format="iso", batch_size=500, *, after_batch=None, expected_sha=None,
           file_format="csv", declaration=None):
    """Capture a file's bytes, then stage its rows. Statements (MT940, camt.053) are settlement files whose
    merchant and account are declared here, because a bank statement names only the bank account."""
    scope_id(source)
    if kind not in FIELDS or date_format not in DATE_FORMATS or batch_size < 1:
        raise ValueError("Invalid file kind, date format, or batch size")
    declaration = declaration or {}
    if file_format != "csv":
        if file_format not in FORMATS or kind != "settlement" or date_format != "iso":
            raise ValueError("Statements are settlement files in ISO dates: use --kind settlement")
        try:
            check_declaration(declaration)
        except StatementError as exc:
            raise ValueError(str(exc)) from exc
    elif declaration:
        raise ValueError("Only statement formats take a merchant and account declaration")
    sha, key = storage.capture(path)
    if expected_sha is not None and sha != expected_sha:
        raise InvalidFile("Captured file does not match its manifest hash")
    with db.begin() as conn:
        identity = dict(source=source, kind=kind, date_format=date_format, sha=sha, schema=SCHEMA_VERSION,
                        file_format=file_format, declaration=json_text(declaration))
        query(conn, """
            INSERT INTO input_files(source, kind, schema_version, date_format, sha256, storage_key, file_format,
                                    declaration)
            VALUES (:source,:kind,:schema,:date_format,:sha,:key,:file_format,CAST(:declaration AS jsonb))
            ON CONFLICT DO NOTHING
        """, **identity, key=key)
        file_id, status = query(conn, """
            SELECT id,status FROM input_files
            WHERE source=:source AND kind=:kind AND schema_version=:schema
              AND date_format=:date_format AND sha256=:sha AND file_format=:file_format
              AND declaration=CAST(:declaration AS jsonb)
        """, **identity).one()
    if status == "staged":
        return file_id
    if status == "rejected":
        raise InvalidFile(f"File {file_id} was previously rejected")

    with operation(db, "ingest", file_id=file_id) as run:
        try:
            rows = (extract(storage.locate(key), kind) if file_format == "csv"
                    else extract_statement(storage.locate(key), file_format, declaration))
            count = 0
            while batch := list(islice(rows, batch_size)):
                with db.begin() as conn:
                    status = query(conn, "SELECT status FROM input_files WHERE id=:id FOR UPDATE",
                                   id=file_id).scalar_one()
                    if status == "staged":
                        return file_id
                    if status != "loading":
                        raise InvalidFile(f"File {file_id} was rejected during ingestion")
                    conn.execute(text("""
                        INSERT INTO staged_rows(file_id,row_number,payload) VALUES (:file,:row,:payload)
                        ON CONFLICT DO NOTHING
                    """), [{"file": file_id, **row} for row in batch])
                    count = batch[-1]["row"]
                    query(conn, """
                        UPDATE input_files SET row_count=greatest(row_count,:count),updated_at=clock_timestamp()
                        WHERE id=:id
                    """, id=file_id, count=count)
                if after_batch:
                    after_batch()
            with db.begin() as conn:
                query(conn, """
                    UPDATE input_files SET status='staged',row_count=:count,updated_at=clock_timestamp()
                    WHERE id=:id AND status='loading'
                """, id=file_id, count=count)
        except (InvalidFile, csv.Error, UnicodeError) as exc:
            reason = (str(exc) if isinstance(exc, InvalidFile) else "Invalid CSV structure or UTF-8 encoding"
                      if file_format == "csv" else "Invalid statement structure or encoding")
            with db.begin() as conn:
                query(conn, """
                    UPDATE input_files SET status='rejected',error=:reason,updated_at=clock_timestamp()
                    WHERE id=:id AND status='loading'
                """, id=file_id, reason=reason)
            event("ingest", run_id=run, file_id=file_id, error="invalid_file")
            raise InvalidFile(f"File {file_id}: {reason}") from exc
    return file_id
