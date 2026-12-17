"""
Turns the Ministries Master List spreadsheet into data.js for the directory page.

Usage (re-run any time the spreadsheet changes):
    python build_data.py                       # reads private/Ministries Master List.xlsx
    python build_data.py "path/to/other.xlsx"  # or a specific file

What it reads:
  * "Contact List"       -> the ministries (source of truth). Columns A-B are ministry and
                            category; from column C onward every 3 columns are one person
                            (name, phone, email). The headers only go to "Coordinator 2", but
                            some rows have a 3rd/4th person past that, so all columns are read.
  * "Pastoral Counsel "  -> council roster (optional, shown as its own tab).
  * "Finance Counsel"    -> council roster, if it ever gets rows (currently headers only).
What it skips:
  * "Small contact list DO NOT Update" (formula copies of Contact List, some broken)
  * "Emails" as a view (a flat name/phone/email list); it is only used by the Data check,
    to spot conflicting numbers/emails and people who appear nowhere else.

It never "fixes" data: it only tidies formatting (phone numbers, stray invisible characters)
and writes a list of possible problems to data.js so the page can show them under "Data check".
"""
import json
import re
import sys
import unicodedata
from datetime import datetime
from pathlib import Path

import openpyxl

HERE = Path(__file__).resolve().parent
DEFAULT_XLSX = HERE / "private" / "Ministries Master List.xlsx"
# Second workbook: lectors / extraordinary ministers / ushers per Mass. Optional; the tab is
# simply left out when the file isn't there.
MASS_XLSX = HERE / "private" / "LectEmUs_Dir.xlsx"
MASS_ROLES = ("Lectors", "Extraordinary Ministers", "Ushers")
OUT = HERE / "data.js"

# Name-field text that is a note, not a person.
PLACEHOLDER_PATTERNS = [
    (re.compile(r"^needed$", re.I), "open"),
    (re.compile(r"^sublist:", re.I), "note"),
    (re.compile(r"look on fb", re.I), "note"),
    (re.compile(r"^ministry\s*&\s*formation director$", re.I), "staff"),
]


def clean_text(v):
    """String with invisible formatting characters and stray whitespace removed."""
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    s = str(v)
    # Drop Unicode "format" characters (e.g. U+202C POP DIRECTIONAL FORMATTING) and tabs.
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Cf")
    s = s.replace("\t", " ").replace("\xa0", " ")
    return re.sub(r"\s+", " ", s).strip()


def clean_phone(v):
    s = clean_text(v)
    if not s:
        return ""
    if not re.search(r"\d{3}", s):
        return ""  # not a phone number (text in the wrong column; kept as a note instead)
    digits = re.sub(r"\D", "", s)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    if len(digits) == 10:
        return f"({digits[:3]}) {digits[3:6]}-{digits[6:]}"
    return s  # unusual format: show as typed


def clean_email(v):
    s = clean_text(v).replace(" ", "")
    return s if "@" in s else ""


def split_role(name):
    """'Barbara Elias - Core Faciliator' -> ('Barbara Elias', 'Core Faciliator')."""
    m = re.match(r"^(.*?)\s+-\s+(.+)$", name)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    m = re.match(r"^(.*?),\s*(Spiritual Companion.*)$", name, re.I)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    m = re.match(r"^(.*?)\s*\(([^)]+)\)$", name)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    return name, ""


def person_key(name):
    return re.sub(r"[^a-z]", "", name.lower())


def read_ministries(wb):
    ws = wb["Contact List"]
    header = [clean_text(c.value) for c in ws[1]]
    ministries, notes_seen = [], []
    for row in ws.iter_rows(min_row=2, values_only=True):
        name = clean_text(row[0]) if row else ""
        if not name:
            continue
        category = clean_text(row[1]) or "Uncategorized"
        people, notes, is_open = [], [], False
        # Columns C.. in triples: (name, phone, email). Slot 0 = Director, then Coordinators.
        for slot, start in enumerate(range(2, len(row), 3)):
            raw_name = clean_text(row[start]) if start < len(row) else ""
            phone = clean_phone(row[start + 1]) if start + 1 < len(row) else ""
            email = clean_email(row[start + 2]) if start + 2 < len(row) else ""
            # Text typed into a phone/email column that isn't a phone or email
            # (e.g. a name in the email column) is kept as a note, never dropped.
            for col in (start + 1, start + 2):
                stray = clean_text(row[col]) if col < len(row) else ""
                if stray and "@" not in stray and not re.search(r"\d{3}", stray):
                    notes.append(f"Also listed: {stray}")
            if not (raw_name or phone or email):
                continue
            title = "Director" if slot == 0 else "Coordinator"
            kind = None
            for pat, k in PLACEHOLDER_PATTERNS:
                if pat.search(raw_name):
                    kind = k
                    break
            if kind == "open":
                is_open = True
                notes.append(f"{title} position open")
                continue
            if kind == "note":
                notes.append(raw_name.replace("Sublist:", "Team:").strip())
                continue
            if kind == "staff":
                # A staff title, not a named person; show it as the role.
                people.append({"name": raw_name, "title": title, "role": "", "phone": phone,
                               "email": email, "isTitle": True})
                continue
            pname, role = split_role(raw_name) if raw_name else ("(no name)", "")
            people.append({"name": pname, "title": title, "role": role,
                           "phone": phone, "email": email})
        if not people and not notes:
            is_open = True
            notes.append("No contact listed")
        ministries.append({"name": name, "category": category, "people": people,
                           "notes": notes, "open": is_open})
    return ministries, header


def read_council(wb, sheet_name):
    match = next((s for s in wb.sheetnames if s.strip().lower() == sheet_name.lower()), None)
    if not match:
        return []
    ws = wb[match]
    members = []
    for row in ws.iter_rows(min_row=2, values_only=True):
        first, last = clean_text(row[0]), clean_text(row[1])
        if not (first or last):
            continue
        last = re.sub(r",\s*[A-Z.]{1,6}$", "", last)  # "Kwebuza, AJ" -> "Kwebuza" (keeps names matching)
        roles = clean_text(row[4]) if len(row) > 4 else ""
        members.append({"name": f"{first} {last}".strip(), "email": clean_email(row[2]),
                        "phone": clean_phone(row[3]),
                        "roles": [r.strip() for r in re.split(r",\s*(?![^()]*\))", roles) if r.strip()]})
    return members


def read_emails_sheet(wb):
    if "Emails" not in wb.sheetnames:
        return []
    out = []
    for row in wb["Emails"].iter_rows(values_only=True):
        name = clean_text(row[1]) if len(row) > 1 else ""
        if not name:
            continue
        name, _ = split_role(name)
        out.append({"name": name, "phone": clean_phone(row[2]) if len(row) > 2 else "",
                    "email": clean_email(row[3]) if len(row) > 3 else ""})
    return out


def find_issues(ministries, councils, email_list):
    """Things that look inconsistent. Reported, never auto-fixed."""
    issues = []
    by_key = {}
    for m in ministries:
        for p in m["people"]:
            if p.get("isTitle"):
                continue
            by_key.setdefault(person_key(p["name"]), []).append((p, m["name"]))
    for cname, members in councils.items():
        for c in members:
            by_key.setdefault(person_key(c["name"]), []).append((c, cname))
    directory_keys = set(by_key)
    for e in email_list:
        by_key.setdefault(person_key(e["name"]), []).append((e, "Emails sheet"))
    for e in email_list:
        if person_key(e["name"]) not in directory_keys:
            issues.append({"type": "Only in the Emails sheet", "who": e["name"],
                           "detail": f"Not listed under any ministry or council, so not shown in the directory. "
                                     f"{' '.join(x for x in (e['phone'], e['email']) if x)}"})

    # Same phone under different names (skips shared lines like the parish office).
    phone_names = {}
    for k, entries in by_key.items():
        for p, where in entries:
            if p.get("phone"):
                phone_names.setdefault(p["phone"], {}).setdefault(k, (p["name"], set()))[1].add(where)
    for phone, names in phone_names.items():
        if 1 < len(names) <= 3:
            who = " / ".join(n for n, _ in names.values())
            issues.append({"type": "Same phone, different names", "who": who,
                           "detail": f"{phone} is listed for each. Same person or household, or a typo?"})

    for entries in by_key.values():
        name = entries[0][0]["name"]
        for field, label in (("phone", "phone numbers"), ("email", "emails")):
            vals = {}
            for p, where in entries:
                v = p.get(field, "")
                if v:
                    vals.setdefault(v.lower(), (v, []))[1].append(where)
            if len(vals) > 1:
                detail = "; ".join(f"{v} ({', '.join(sorted(set(w)))})" for v, w in vals.values())
                issues.append({"type": "Different " + label, "who": name, "detail": detail})

    # Near-identical names (e.g. "Irene Vaugn" vs "Irene Vaughn").
    keys = sorted(by_key)
    def close(a, b):
        if abs(len(a) - len(b)) > 1 or a == b:
            return False
        # one insertion/deletion/substitution apart
        i = j = diff = 0
        while i < len(a) and j < len(b):
            if a[i] == b[j]:
                i += 1; j += 1; continue
            diff += 1
            if diff > 1:
                return False
            if len(a) > len(b): i += 1
            elif len(b) > len(a): j += 1
            else: i += 1; j += 1
        return diff + (len(a) - i) + (len(b) - j) <= 1
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if len(a) > 6 and close(a, b):
                na, nb = by_key[a][0][0]["name"], by_key[b][0][0]["name"]
                issues.append({"type": "Similar spelling", "who": f"{na} / {nb}",
                               "detail": "Possibly the same person spelled two ways."})

    # Open positions that a council roster says are filled.
    for m in ministries:
        if not m["open"]:
            continue
        base = re.sub(r"\(.*?\)", "", m["name"]).strip().lower()
        for cname, members in councils.items():
            for c in members:
                if any(base and base in r.lower() for r in c["roles"]):
                    issues.append({"type": "Open, but someone is listed", "who": m["name"],
                                   "detail": f"Marked NEEDED, but {cname} lists {c['name']} "
                                             f"({'; '.join(c['roles'])})."})
    cats = sorted({m["category"] for m in ministries})
    if "Faith Formation" in cats and "Formation Ministry" in cats:
        issues.append({"type": "Two similar categories", "who": "Faith Formation / Formation Ministry",
                       "detail": "Shown as separate groups. Merge them in the sheet if they are the same."})
    return issues


def read_mass_teams(path):
    """One entry per sheet (a Mass time, or off-Mass shift cover). Each sheet has the three role
    lists side by side: a row with the role titles, a header row under it, then one person per
    row as First, Last, Phone, Email, Trained ("X")."""
    wb = openpyxl.load_workbook(path, data_only=True)
    out = []
    for ws in wb.worksheets:
        rows = list(ws.iter_rows(values_only=True))
        title_row = next((i for i, r in enumerate(rows) if any(clean_text(c) in MASS_ROLES for c in r)), None)
        if title_row is None:
            continue
        starts = {clean_text(c): j for j, c in enumerate(rows[title_row]) if clean_text(c) in MASS_ROLES}
        roles = {}
        for role in MASS_ROLES:
            members = []
            j = starts.get(role)
            if j is not None:
                for r in rows[title_row + 2:]:  # skip the "First Name / Last Name..." header row
                    cell = lambda k: r[j + k] if j + k < len(r) else None
                    name = " ".join(x for x in (clean_text(cell(0)), clean_text(cell(1))) if x)
                    if not name:
                        continue
                    members.append({"name": name, "phone": clean_phone(cell(2)), "email": clean_email(cell(3)),
                                    "trained": bool(clean_text(cell(4)))})
            roles[role] = members
        out.append({"name": clean_text(rows[0][0]) or ws.title, "short": ws.title, "roles": roles})
    return out


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    wb = openpyxl.load_workbook(src, data_only=True)
    ministries, _ = read_ministries(wb)
    councils = {}
    for sheet, label in (("Pastoral Counsel", "Pastoral Council"), ("Finance Counsel", "Finance Council")):
        members = read_council(wb, sheet)
        if members:
            councils[label] = members
    issues = find_issues(ministries, councils, read_emails_sheet(wb))
    data = {
        "source": src.name,
        "built": datetime.now().strftime("%B %d, %Y").replace(" 0", " "),
        "ministries": ministries,
        "councils": councils,
        "issues": issues,
    }
    if MASS_XLSX.exists():
        data["mass"] = read_mass_teams(MASS_XLSX)
    OUT.write_text("// Generated by build_data.py from the spreadsheet. Do not edit by hand; edit the\n"
                   "// spreadsheet and re-run: python build_data.py\nwindow.DIRECTORY = "
                   + json.dumps(data, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
    people = {person_key(p["name"]) for m in ministries for p in m["people"] if not p.get("isTitle")}
    print(f"{len(ministries)} ministries, {len(people)} people, "
          f"{sum(len(v) for v in councils.values())} council members, {len(issues)} data issues -> {OUT.name}")


if __name__ == "__main__":
    main()
