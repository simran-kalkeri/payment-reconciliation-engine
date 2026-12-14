"""Read bank statements (SWIFT MT940 and ISO 20022 camt.053) as settlement rows.

A statement belongs to one bank account, so the merchant and account it settles are declared when the
file is ingested. Each booked entry becomes one settlement row with the same columns as the CSV contract:
credits are payments and debits are reversals. The raw statement is captured unchanged before parsing.
"""

import re
import xml.etree.ElementTree as ElementTree
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation

from .contracts import BUSINESS_TZ

FORMATS = ("mt940", "camt053")
UTR = re.compile(r"(?<![0-9])([0-9]{12})(?![0-9])")
UTR_LABELLED = re.compile(r"UTR[\s:/-]*([0-9]{12})(?![0-9])", re.IGNORECASE)


class StatementError(ValueError):
    pass


def check_declaration(declaration):
    if not isinstance(declaration, dict) or not all(
            isinstance(declaration.get(key), str) and declaration[key].strip() for key in ("merchant", "account")):
        raise StatementError("A statement needs a declared merchant and account")
    published = declaration.get("published_at", "23:59")
    if not re.fullmatch(r"([01][0-9]|2[0-3]):[0-5][0-9]", published):
        raise StatementError("published_at must be a local time such as 18:30")
    return time.fromisoformat(published)


def find_utr(*texts):
    for value in texts:
        if value and (found := UTR_LABELLED.search(value)):
            return found.group(1)
    for value in texts:
        if value and (found := UTR.search(value)):
            return found.group(1)
    return ""


def row(declaration, published, *, entry_id, reference, currency, net, fee, booked, utr, reversal):
    return {
        "id": entry_id, "merchant": declaration["merchant"], "account": declaration["account"],
        "reference": reference, "currency": currency, "net": net, "fee": fee,
        "settlement_date": booked.isoformat(),
        "available_at": datetime.combine(booked, published, tzinfo=BUSINESS_TZ).isoformat(),
        "utr": utr, "entry_type": "reversal" if reversal else "payment",
    }


# -- MT940 ---------------------------------------------------------------------------------------------

STATEMENT_LINE = re.compile(
    r"(?P<value>[0-9]{6})(?P<entry>[0-9]{4})?(?P<mark>RC|RD|C|D)(?P<funds>[A-Z])?(?P<amount>[0-9]+,[0-9]{0,2})"
    r"(?P<type>[NSF][A-Z0-9]{3})(?P<customer>(?:(?!//)[^\n]){1,16}?)(?://(?P<bank>[^\n]{1,16}))?(?:\n(?P<extra>.{0,34}))?$",
    re.DOTALL)


def mt940_amount(text):
    whole, _, fraction = text.partition(",")
    return f"{int(whole)}.{(fraction + '00')[:2]}"


def mt940_date(text):
    return date(2000 + int(text[:2]), int(text[2:4]), int(text[4:6]))


def mt940_fields(text):
    """Split a statement into (tag, value) pairs; a field continues until the next line that opens a tag."""
    fields, tag, lines = [], None, []
    for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if match := re.match(r"^:([0-9]{2}[A-Z]?):(.*)$", line):
            if tag:
                fields.append((tag, "\n".join(lines)))
            tag, lines = match.group(1), [match.group(2)]
        elif tag is not None and line not in ("-", "-}", "}"):
            lines.append(line)
    if tag:
        fields.append((tag, "\n".join(lines)))
    return fields


def parse_mt940(raw, declaration):
    published = check_declaration(declaration)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise StatementError("MT940 statement is not valid UTF-8") from exc
    fields = mt940_fields(text)
    if not any(tag == "20" for tag, _ in fields) or not any(tag in ("60F", "60M") for tag, _ in fields):
        raise StatementError("MT940 statement needs :20: and an opening balance :60F:")
    currency, statement, entries, pending = None, None, [], None
    for tag, value in fields:
        if tag == "20":
            statement = value.strip()
        elif tag in ("60F", "60M"):
            balance = re.fullmatch(r"[CD][0-9]{6}([A-Z]{3})[0-9]+,[0-9]{0,2}", value.strip())
            if not balance:
                raise StatementError("Opening balance :60F: is malformed")
            currency = balance.group(1)
        elif tag == "61":
            if pending:
                entries.append(pending)
            line = STATEMENT_LINE.match(value.strip())
            if not line:
                raise StatementError(f"Statement line {len(entries) + 1} is malformed")
            pending = dict(line.groupdict(), info="")
        elif tag == "86" and pending is not None:
            pending["info"] = value.replace("\n", "")
    if pending:
        entries.append(pending)
    rows = []
    for number, entry in enumerate(entries, 1):
        value_date = mt940_date(entry["value"])
        booked = value_date
        if entry["entry"]:
            booked = date(value_date.year, int(entry["entry"][:2]), int(entry["entry"][2:]))
            if (booked - value_date).days < -180:
                booked = booked.replace(year=booked.year + 1)
            elif (booked - value_date).days > 180:
                booked = booked.replace(year=booked.year - 1)
        customer = entry["customer"].strip()
        reference = customer if customer.upper() != "NONREF" else (entry["bank"] or "").strip()
        rows.append(row(declaration, published, entry_id=f"{statement}:{number}:{(entry['bank'] or '').strip()}",
                        reference=reference, currency=currency, net=mt940_amount(entry["amount"]), fee="0.00",
                        booked=booked, utr=find_utr(entry["info"], entry["extra"] or "", entry["bank"] or ""),
                        reversal=entry["mark"] in ("D", "RC")))
    return rows


# -- camt.053 ------------------------------------------------------------------------------------------

def parse_camt053(raw, declaration):
    published = check_declaration(declaration)
    if re.search(rb"<!(DOCTYPE|ENTITY)", raw[:4096], re.IGNORECASE):
        raise StatementError("camt.053 statements must not declare a DTD or entities")
    try:
        root = ElementTree.fromstring(raw)
    except ElementTree.ParseError as exc:
        raise StatementError("camt.053 statement is not well-formed XML") from exc

    def text(node, path):
        found = node.find("/".join(f"{{*}}{part}" for part in path.split("/")))
        return found.text.strip() if found is not None and found.text else ""

    statements = root.findall(".//{*}Stmt")
    if not statements:
        raise StatementError("camt.053 document has no Stmt element")
    rows = []
    for statement in statements:
        statement_id = text(statement, "Id")
        for number, entry in enumerate(statement.findall("{*}Ntry"), 1):
            if text(entry, "Sts") not in ("BOOK", "") and text(entry, "Sts/Cd") not in ("BOOK", ""):
                continue
            amount = entry.find("{*}Amt")
            if amount is None or not amount.text:
                raise StatementError(f"Entry {number} has no amount")
            direction = text(entry, "CdtDbtInd")
            if direction not in ("CRDT", "DBIT"):
                raise StatementError(f"Entry {number} has no credit or debit indicator")
            reversal = (direction == "DBIT") != (text(entry, "RvslInd").lower() == "true")
            booked_text = text(entry, "BookgDt/Dt") or text(entry, "BookgDt/DtTm")[:10]
            if not booked_text:
                raise StatementError(f"Entry {number} has no booking date")
            details = entry.find("{*}NtryDtls/{*}TxDtls")
            details = details if details is not None else entry
            charges = sum_charges(details) or sum_charges(entry)
            reference = text(details, "Refs/EndToEndId")
            if not reference or reference.upper() == "NOTPROVIDED":
                # Free-text remittance usually starts with the payer's reference.
                reference = (text(details, "RmtInf/Strd/CdtrRefInf/Ref")
                             or (text(details, "RmtInf/Ustrd").split() or [""])[0] or text(entry, "NtryRef"))
            bank_id = text(entry, "AcctSvcrRef") or text(details, "Refs/AcctSvcrRef") or str(number)
            utr = find_utr(text(details, "Refs/ClrSysRef"), text(details, "Refs/TxId"),
                           text(details, "RmtInf/Ustrd"), text(entry, "AddtlNtryInf"))
            rows.append(row(declaration, published, entry_id=f"{statement_id}:{bank_id}", reference=reference,
                            currency=amount.get("Ccy", ""), net=amount.text.strip(), fee=charges or "0.00",
                            booked=date.fromisoformat(booked_text), utr=utr, reversal=reversal))
    return rows


def sum_charges(node):
    """Charges the bank deducted from this entry, from Chrgs/TtlChrgsAndTaxAmt or its records."""
    total = node.find("{*}Chrgs/{*}TtlChrgsAndTaxAmt")
    if total is not None and total.text:
        return total.text.strip()
    records = [record.find("{*}Amt") for record in node.findall("{*}Chrgs/{*}Rcrd")]
    values = [record.text.strip() for record in records if record is not None and record.text]
    if not values:
        return ""
    try:
        return str(sum((Decimal(value) for value in values), Decimal("0")))
    except InvalidOperation as exc:
        raise StatementError("A charge amount is not a number") from exc


def parse(file_format, raw, declaration):
    if file_format == "mt940":
        return parse_mt940(raw, declaration)
    if file_format == "camt053":
        return parse_camt053(raw, declaration)
    raise StatementError(f"Unknown statement format {file_format}")
