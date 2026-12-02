"""CSV & Excel (.xlsx) bulk member import, downloadable templates, and member directory export."""
import csv
import io
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill

from billing import services as billing
from core.models import Branch
from core.services import audit, normalize_phone
from members.models import Member, Membership, Plan, add_months

TEMPLATE_HEADERS = [
    "name", "phone", "email", "plan", "start_date", "end_date",
    "opening_balance", "branch", "dob", "gender", "address", "gstin", "biometric_id",
]

HEADER_ALIASES = {
    "full_name": "name",
    "member_name": "name",
    "mobile": "phone",
    "phone_number": "phone",
    "contact": "phone",
    "mail": "email",
    "email_id": "email",
    "membership": "plan",
    "plan_name": "plan",
    "joined_on": "start_date",
    "join_date": "start_date",
    "start": "start_date",
    "expiry": "end_date",
    "expiry_date": "end_date",
    "end": "end_date",
    "balance": "opening_balance",
    "due": "opening_balance",
    "dues": "opening_balance",
    "pending_amount": "opening_balance",
    "opening_dues": "opening_balance",
    "home_branch": "branch",
    "birthday": "dob",
    "date_of_birth": "dob",
    "bio_id": "biometric_id",
}


def _norm_header(h):
    key = str(h or "").strip().lower().replace(" ", "_").replace("-", "_")
    return HEADER_ALIASES.get(key, key)


def _parse_date(val):
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d %b %Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    raise ValueError("Use YYYY-MM-DD (or DD/MM/YYYY) date format.")


def _parse_paise(val):
    if val is None or str(val).strip() == "":
        return 0
    s = str(val).strip().replace(",", "").replace("₹", "").replace("Rs.", "").replace("Rs", "").strip()
    try:
        dec = Decimal(s)
    except InvalidOperation:
        raise ValueError("Opening balance must be a valid rupee amount.")
    if dec < 0:
        raise ValueError("Opening balance cannot be negative.")
    return int((dec * 100).quantize(Decimal("1")))


def parse_spreadsheet(f):
    """Reads CSV or XLSX uploaded file into list of normalized dicts (row numbers 2-based)."""
    raw = f.read()
    name = (getattr(f, "name", "") or "").lower()
    is_xlsx = name.endswith(".xlsx") or raw[:2] == b"PK"
    if is_xlsx:
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        ws = wb.active
        it = ws.iter_rows(values_only=True)
        try:
            headers = [_norm_header(h) for h in next(it)]
        except StopIteration:
            return []
        rows = []
        for idx, vals in enumerate(it, start=2):
            if not any(v is not None and str(v).strip() != "" for v in vals):
                continue
            rows.append((idx, {headers[j]: vals[j] for j in range(min(len(headers), len(vals)))}))
        return rows
    text = raw.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        return []
    norm_fields = [_norm_header(h) for h in reader.fieldnames]
    out = []
    for idx, row in enumerate(reader, start=2):
        cleaned = {norm_fields[j]: row[orig] for j, orig in enumerate(reader.fieldnames) if orig is not None}
        if any(str(v or "").strip() != "" for v in cleaned.values()):
            out.append((idx, cleaned))
    return out


def generate_template(gym, fmt="xlsx"):
    plans = list(Plan.objects.filter(gym=gym, kind=Plan.MEMBERSHIP, is_active=True))
    branches = list(gym.branches.all())
    sample_plan = plans[0].name if plans else "Monthly"
    sample_branch = branches[0].name if branches else "Main"
    today = date.today()
    sample1 = [
        "Arjun Mehta", "9876543210", "arjun@example.com", sample_plan,
        today.isoformat(), (today + timedelta(days=30)).isoformat(), "0", sample_branch,
        "1996-05-14", "Male", "Indiranagar, Bengaluru", "", "",
    ]
    sample2 = [
        "Priya Sharma", "9876501234", "", sample_plan,
        "", (today + timedelta(days=60)).isoformat(), "1500", sample_branch,
        "", "Female", "", "", "",
    ]

    if fmt == "csv":
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(TEMPLATE_HEADERS)
        w.writerow(sample1)
        w.writerow(sample2)
        return out.getvalue().encode("utf-8"), "text/csv", "gymora-member-import-template.csv"

    wb = Workbook()
    ws = wb.active
    ws.title = "Members"
    ws.append(TEMPLATE_HEADERS)
    ws.append(sample1)
    ws.append(sample2)
    header_fill = PatternFill("solid", fgColor="EA580C")
    header_font = Font(bold=True, color="FFFFFF")
    for cell in ws[1]:
        cell.fill = header_fill
        cell.font = header_font
    widths = [20, 15, 24, 18, 13, 13, 16, 16, 13, 10, 28, 17, 14]
    for col_idx, w_val in enumerate(widths, start=1):
        ws.column_dimensions[ws.cell(1, col_idx).column_letter].width = w_val

    ref = wb.create_sheet("Valid Plans & Guide")
    ref.append(["Column", "Required", "Notes"])
    for cell in ref[1]:
        cell.font = Font(bold=True)
    guides = [
        ("name", "Yes", "Member full name"),
        ("phone", "Yes", "10-digit Indian mobile (e.g. 9876543210) or with country code"),
        ("email", "Optional", "Used for receipts, renewal reminders & member app link"),
        ("plan", "Yes", "Must match an active membership plan name listed below"),
        ("start_date", "Optional", "YYYY-MM-DD (if blank, inferred from end_date)"),
        ("end_date", "Yes", "YYYY-MM-DD (current membership expiry date)"),
        ("opening_balance", "Optional", "Pending dues in rupees (e.g. 1500). Creates an unpaid due invoice if > 0"),
        ("branch", "Optional", "Branch name or code (defaults to selected branch)"),
        ("dob / gender / address / gstin / biometric_id", "Optional", "Optional profile details"),
    ]
    for row in guides:
        ref.append(list(row))
    ref.append([])
    ref.append(["Available Membership Plans", "Months", "Days", "Roaming"])
    for p in plans:
        ref.append([p.name, p.months, p.days, "All branches" if p.all_branches else "Home branch only"])
    ref.append([])
    ref.append(["Branches", "Invoice Prefix"])
    for b in branches:
        ref.append([b.name, b.code])
    for col in ("A", "B", "C", "D"):
        ref.column_dimensions[col].width = 34 if col != "C" else 56

    buf = io.BytesIO()
    wb.save(buf)
    return (
        buf.getvalue(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "gymora-member-import-template.xlsx",
    )


def run_member_import(request, file_obj, default_branch, dry_run=False):
    """Validates & imports CSV/XLSX rows atomically, creating memberships and optional opening balance dues."""
    from members.views import MemberSerializer  # avoid circular import at module load

    gym = request.user.gym
    today = date.today()
    plans = {p.name.strip().lower(): p for p in Plan.objects.filter(gym=gym, kind=Plan.MEMBERSHIP)}
    branches_by_name = {b.name.strip().lower(): b for b in gym.branches.all()}
    branches_by_code = {b.code.strip().lower(): b for b in gym.branches.all()}

    try:
        rows = parse_spreadsheet(file_obj)
    except Exception as exc:
        return 400, {"imported": 0, "errors": [{"row": 1, "error": f"Could not read file: {exc}"}]}

    if not rows:
        return 400, {"imported": 0, "errors": [{"row": 1, "error": "The uploaded file has no data rows."}]}

    errors = []
    preview = []
    opening_balance_total = 0
    seen_bio = set()
    imported_count = 0

    with transaction.atomic():
        for row_num, r in rows:
            raw_branch = str(r.get("branch") or "").strip().lower()
            branch = branches_by_name.get(raw_branch) or branches_by_code.get(raw_branch) or default_branch
            if raw_branch and not (branches_by_name.get(raw_branch) or branches_by_code.get(raw_branch)):
                errors.append({"row": row_num, "error": f"Unknown branch '{r.get('branch')}'."})
                continue
            if not request.user.is_owner and request.user.restrict_to_branch and branch.id != request.user.branch_id:
                errors.append({"row": row_num, "error": "You can only import members into your assigned branch."})
                continue

            plan_name = str(r.get("plan") or "").strip()
            plan = plans.get(plan_name.lower())
            if not plan:
                errors.append({"row": row_num, "error": f"Unknown membership plan '{plan_name}'."})
                continue

            try:
                end = _parse_date(r.get("end_date"))
                start = _parse_date(r.get("start_date"))
                dob = _parse_date(r.get("dob"))
                opening_paise = _parse_paise(r.get("opening_balance"))
            except ValueError as ve:
                errors.append({"row": row_num, "error": str(ve)})
                continue

            if not end:
                errors.append({"row": row_num, "error": "end_date (expiry date) is required."})
                continue
            if not start:
                inferred = add_months(end + timedelta(days=1), -plan.months) - timedelta(days=plan.days - 1) if (plan.months or plan.days) else end
                start = min(inferred, end)
            if end < start:
                errors.append({"row": row_num, "error": "end_date must be on or after start_date."})
                continue

            bio = str(r.get("biometric_id") or "").strip()
            if bio:
                if bio in seen_bio:
                    errors.append({"row": row_num, "error": f"Duplicate biometric_id '{bio}' inside this file."})
                    continue
                seen_bio.add(bio)

            payload = {
                "name": str(r.get("name") or "").strip(),
                "phone": str(r.get("phone") or "").strip(),
                "email": str(r.get("email") or "").strip(),
                "branch": branch.id,
                "dob": dob.isoformat() if dob else None,
                "gender": str(r.get("gender") or "").strip()[:10],
                "address": str(r.get("address") or "").strip(),
                "gstin": str(r.get("gstin") or "").strip().upper()[:15],
                "biometric_id": bio,
            }
            s = MemberSerializer(data=payload, context={"request": request})
            if not s.is_valid():
                errors.append({"row": row_num, "error": s.errors})
                continue

            if len(preview) < 15:
                preview.append({
                    "row": row_num,
                    "name": payload["name"],
                    "phone": normalize_phone(payload["phone"]),
                    "plan": plan.name,
                    "branch": branch.name,
                    "start_date": start.isoformat(),
                    "end_date": end.isoformat(),
                    "opening_balance": opening_paise,
                })
            opening_balance_total += opening_paise

            if not dry_run and not errors:
                m = s.save(gym=gym, code=billing.next_member_code(gym), joined_on=min(start, today))
                Membership.objects.create(
                    member=m, plan=plan, start_date=start, end_date=end, price=plan.price_on(start) or 0
                )
                if opening_paise > 0:
                    billing.create_opening_balance_invoice(
                        request.user, m, opening_paise, label=f"Opening balance ({plan.name} - imported)"
                    )
                imported_count += 1

        if dry_run or errors:
            transaction.set_rollback(True)

    if errors:
        return 400, {
            "dry_run": dry_run,
            "total_rows": len(rows),
            "imported": 0,
            "valid_count": max(0, len(rows) - len(errors)),
            "opening_balance_total": opening_balance_total,
            "errors": errors,
            "preview": preview,
        }
    if dry_run:
        return 200, {
            "dry_run": True,
            "total_rows": len(rows),
            "imported": 0,
            "valid_count": len(rows),
            "opening_balance_total": opening_balance_total,
            "errors": [],
            "preview": preview,
        }
    audit(request.user, "member.import", gym, count=imported_count, opening_balance=opening_balance_total)
    return 200, {"imported": imported_count, "opening_balance_total": opening_balance_total}


def export_members(gym_id, qs, fmt="csv"):
    from billing.models import Invoice, with_balance

    today = date.today()
    rows = list(qs.select_related("branch").prefetch_related("memberships__plan"))
    dues_map = {}
    for inv in with_balance(Invoice.objects.filter(gym=gym_id, member_id__in=[m.id for m in rows])).filter(balance_due__gt=0):
        dues_map[inv.member_id] = dues_map.get(inv.member_id, 0) + inv.balance_due

    headers = ["code", "name", "phone", "email", "branch", "joined_on", "status", "current_plan", "end_date", "due_rupees", "dob", "gender", "address", "gstin"]
    records = []
    for m in rows:
        ms = m.memberships.order_by("-end_date").first()
        st = ms.status(today) if ms else "none"
        records.append([
            m.code, m.name, m.phone, m.email, m.branch.name if m.branch_id else "",
            m.joined_on.isoformat(), st, ms.plan.name if ms else "",
            ms.end_date.isoformat() if ms else "", f"{dues_map.get(m.id, 0) / 100:.2f}",
            m.dob.isoformat() if m.dob else "", m.gender, m.address, m.gstin,
        ])

    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = "Members"
        ws.append(headers)
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for rec in records:
            ws.append(rec)
        buf = io.BytesIO()
        wb.save(buf)
        return (
            buf.getvalue(),
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            f"members-{today}.xlsx",
        )

    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(headers)
    w.writerows(records)
    return out.getvalue().encode("utf-8"), "text/csv", f"members-{today}.csv"
