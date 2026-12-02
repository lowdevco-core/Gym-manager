from datetime import date, timedelta

from django.db.models import Count, Exists, Max, OuterRef, Sum

from core.models import Branch, User
from members.models import Member, Membership

from .models import CreditNote, Expense, Invoice, InvoiceLine, Payment, with_balance


def _split_tax(inv, amount):
    """Tax inside part of an invoice (e.g. a credit note), in the same proportion as the invoice."""
    if not inv.total:
        return 0, 0, 0, 0
    f = amount / inv.total
    return round(inv.taxable * f), round(inv.cgst * f), round(inv.sgst * f), round(inv.igst * f)


def build_report(gym_id, start, end, branch_id=None):
    pays = Payment.objects.filter(gym=gym_id, date__gte=start, date__lte=end)
    invoices = Invoice.objects.filter(gym=gym_id, date__gte=start, date__lte=end)
    expenses = Expense.objects.filter(gym=gym_id, date__gte=start, date__lte=end)
    cns = CreditNote.objects.filter(gym=gym_id, date__gte=start, date__lte=end).select_related("invoice")
    period_ms = Membership.objects.filter(member__gym=gym_id, invoice__date__gte=start, invoice__date__lte=end)
    members = Member.objects.filter(gym=gym_id).annotate(last_end=Max("memberships__end_date"))
    due_qs = Invoice.objects.filter(gym=gym_id)

    if branch_id is not None:
        pays = pays.filter(invoice__branch_id=branch_id)
        invoices = invoices.filter(branch_id=branch_id)
        expenses = expenses.filter(branch_id=branch_id)
        cns = cns.filter(invoice__branch_id=branch_id)
        period_ms = period_ms.filter(member__branch_id=branch_id)
        members = members.filter(branch_id=branch_id)
        due_qs = due_qs.filter(branch_id=branch_id)

    earlier = Membership.objects.filter(member=OuterRef("member"), id__lt=OuterRef("id"))
    collection_total = pays.aggregate(s=Sum("amount"))["s"] or 0
    names = {u.id: u.display_name for u in User.objects.filter(id__in=pays.values("received_by"))}
    expenses_total = expenses.aggregate(s=Sum("amount"))["s"] or 0
    today = date.today()

    gst = invoices.aggregate(count=Count("id"), total=Sum("total"), taxable=Sum("taxable"), cgst=Sum("cgst"),
                             sgst=Sum("sgst"), igst=Sum("igst"))
    gst = {k: v or 0 for k, v in gst.items()}
    cn_tax = [0, 0, 0, 0]
    for cn in cns:
        cn_tax = [a + b for a, b in zip(cn_tax, _split_tax(cn.invoice, cn.amount))]
    cn_total = sum(cn.amount for cn in cns)
    due_list = list(with_balance(due_qs).filter(balance_due__gt=0))

    branch_comparison = []
    unallocated_expenses = 0
    if branch_id is None:
        for b in Branch.objects.filter(gym_id=gym_id).order_by("id"):
            b_col = pays.filter(invoice__branch_id=b.id).aggregate(s=Sum("amount"))["s"] or 0
            b_exp = expenses.filter(branch_id=b.id).aggregate(s=Sum("amount"))["s"] or 0
            branch_comparison.append({
                "id": b.id,
                "name": b.name,
                "code": b.code,
                "collections": b_col,
                "expenses": b_exp,
                "profit": b_col - b_exp,
                "dues": sum(i.balance_due for i in due_list if i.branch_id == b.id),
                "active_members": members.filter(branch_id=b.id, last_end__gte=today).count(),
                "joins": members.filter(branch_id=b.id, joined_on__gte=start, joined_on__lte=end).count(),
            })
        unallocated_expenses = expenses.filter(branch__isnull=True).aggregate(s=Sum("amount"))["s"] or 0

    return {
        "start": start, "end": end,
        "branch_id": branch_id,
        "collection_total": collection_total,
        "collection_by_mode": list(pays.values("mode").annotate(total=Sum("amount")).order_by("-total")),
        "collection_by_staff": [{"staff": names.get(r["received_by"], "Online"), "total": r["total"]}
                                for r in pays.values("received_by").annotate(total=Sum("amount")).order_by("-total")],
        # line amounts are before invoice-level discounts
        "billed_by_item": list(InvoiceLine.objects.filter(invoice__in=invoices).values("plan__name")  # null = admission & other fees
                               .annotate(total=Sum("amount"), count=Count("id")).order_by("-total")),
        "expenses_total": expenses_total,
        "expenses_by_category": list(expenses.values("category").annotate(total=Sum("amount")).order_by("-total")),
        "profit": collection_total - expenses_total,  # trainer commissions come in Phase 3
        "joins": members.filter(joined_on__gte=start, joined_on__lte=end).count(),
        "renewals": period_ms.filter(Exists(earlier)).count(),
        "churned": members.filter(last_end__gte=start, last_end__lte=min(end, today - timedelta(days=1))).count(),
        "dues_now": sum(i.balance_due for i in due_list),
        "branch_comparison": branch_comparison,
        "unallocated_expenses": unallocated_expenses,
        "gst": {
            **gst,
            "credit_notes": cn_total,
            "cn_taxable": cn_tax[0], "cn_cgst": cn_tax[1], "cn_sgst": cn_tax[2], "cn_igst": cn_tax[3],
            "net_tax": gst["cgst"] + gst["sgst"] + gst["igst"] - sum(cn_tax[1:]),
        },
    }


def gst_register(gym_id, start, end, branch_id=None):
    """One row per invoice and credit note: the sales register a CA needs for GSTR-1.
    shortcut: CSV/JSON/Excel register, not the GSTN offline-tool JSON schema; add that when a CA asks for direct upload."""
    rows = []
    inv_qs = Invoice.objects.filter(gym=gym_id, date__gte=start, date__lte=end).select_related("member").order_by("date", "id")
    cn_qs = CreditNote.objects.filter(gym=gym_id, date__gte=start, date__lte=end).select_related("invoice__member").order_by("date", "id")
    if branch_id is not None:
        inv_qs = inv_qs.filter(branch_id=branch_id)
        cn_qs = cn_qs.filter(invoice__branch_id=branch_id)
    for inv in inv_qs:
        rows.append({
            "type": "invoice", "number": inv.number, "date": inv.date.isoformat(), "doc_kind": inv.kind,
            "member": inv.member.name, "gstin": inv.member_gstin, "b2b": bool(inv.member_gstin),
            "rate": float(inv.gst_rate), "taxable": inv.taxable, "cgst": inv.cgst, "sgst": inv.sgst, "igst": inv.igst,
            "total": inv.total,
        })
    for cn in cn_qs:
        t, c, s, i = _split_tax(cn.invoice, cn.amount)
        rows.append({
            "type": "credit_note", "number": cn.number, "date": cn.date.isoformat(), "doc_kind": cn.invoice.kind,
            "member": cn.invoice.member.name, "gstin": cn.invoice.member_gstin, "b2b": bool(cn.invoice.member_gstin),
            "rate": float(cn.invoice.gst_rate), "taxable": -t, "cgst": -c, "sgst": -s, "igst": -i, "total": -cn.amount,
            "against": cn.invoice.number,
        })
    return rows
