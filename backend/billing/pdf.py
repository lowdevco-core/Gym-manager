"""Pure-Python PDF invoice generator for Tax Invoice / Bill of Supply downloads."""


def _pdf_escape(text):
    s = str(text or "").replace("\r", " ").replace("\n", ", ")
    # Map common Unicode punctuation / currency symbol to standard WinAnsi ASCII for Helvetica
    s = s.replace("₹", "Rs. ").replace("—", "-").replace("–", "-").replace("·", "|")
    s = s.encode("latin-1", "replace").decode("latin-1")
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _money(paise):
    sign = "-" if paise < 0 else ""
    return f"{sign}Rs. {abs(paise) / 100:,.2f}"


class _Canvas:
    def __init__(self):
        self.pages = [[]]
        self.y = 790

    def page(self):
        return self.pages[-1]

    def ensure_space(self, pts):
        if self.y - pts < 52:
            self.pages.append([])
            self.y = 790

    def text(self, x, y, s, size=10, bold=False, align="left", color=(0.09, 0.09, 0.11)):
        font = "F2" if bold else "F1"
        r, g, b = color
        esc = _pdf_escape(s)
        if align == "right":
            # Approximate Helvetica glyph width (~0.52 * size average per char) cleanly aligns currency columns
            x = x - len(_pdf_escape(s)) * (size * 0.50 if not bold else size * 0.53)
        self.page().append(f"BT /{font} {size} Tf {r:.2f} {g:.2f} {b:.2f} rg 1 0 0 1 {x:.2f} {y:.2f} Tm ({esc}) Tj ET")

    def line(self, x1, y1, x2, y2, width=0.6, color=(0.86, 0.86, 0.88)):
        r, g, b = color
        self.page().append(f"{width:.2f} w {r:.2f} {g:.2f} {b:.2f} RG {x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S")

    def rect(self, x, y, w, h, color=(0.96, 0.96, 0.97)):
        r, g, b = color
        self.page().append(f"{r:.2f} {g:.2f} {b:.2f} rg {x:.2f} {y:.2f} {w:.2f} {h:.2f} re f")

    def build(self):
        objects = []

        def add_obj(body):
            objects.append(body if isinstance(body, bytes) else body.encode("latin-1"))
            return len(objects)

        f1 = add_obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
        f2 = add_obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
        pages_id = add_obj("")  # placeholder replaced below
        page_ids = []
        for cmds in self.pages:
            stream = "\n".join(cmds).encode("latin-1")
            cid = add_obj(b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream")
            pid = add_obj(
                f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 595 842] "
                f"/Resources << /Font << /F1 {f1} 0 R /F2 {f2} 0 R >> >> /Contents {cid} 0 R >>"
            )
            page_ids.append(pid)
        kids = " ".join(f"{pid} 0 R" for pid in page_ids)
        objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("latin-1")
        catalog_id = add_obj(f"<< /Type /Catalog /Pages {pages_id} 0 R >>")

        out = bytearray(b"%PDF-1.4\n")
        offsets = []
        for idx, body in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("latin-1"))
            out.extend(body)
            out.extend(b"\nendobj\n")
        xref = len(out)
        out.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("latin-1"))
        for off in offsets:
            out.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
        out.extend(
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("latin-1")
        )
        return bytes(out)


def _wrap(text, max_chars=58):
    words = str(text or "").split()
    lines, cur = [], []
    for w in words:
        if cur and len(" ".join(cur)) + 1 + len(w) > max_chars:
            lines.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
    if cur:
        lines.append(" ".join(cur))
    return lines or [""]


def invoice_pdf(invoice):
    """Generates a printable A4 PDF binary for any Invoice instance."""
    c = _Canvas()
    gym, member = invoice.gym, invoice.member
    muted = (0.42, 0.42, 0.48)
    accent = (0.91, 0.35, 0.05)

    # Top accent bar
    c.rect(42, 804, 511, 4, color=accent)
    c.text(42, 782, gym.name, size=15, bold=True)
    doc_title = "TAX INVOICE" if invoice.kind == invoice.TAX_INVOICE else "BILL OF SUPPLY"
    c.text(553, 782, doc_title, size=13, bold=True, align="right")

    y = 764
    if gym.address:
        for line in _wrap(gym.address, 48)[:3]:
            c.text(42, y, line, size=9, color=muted)
            y -= 12
    if gym.gstin:
        c.text(42, y, f"GSTIN: {gym.gstin}", size=9, color=muted)
        y -= 12
    if gym.phone:
        c.text(42, y, f"Phone: {gym.phone}", size=9, color=muted)
        y -= 12

    c.text(553, 764, invoice.number, size=10, bold=True, align="right")
    c.text(553, 750, f"Date: {invoice.date:%d %b %Y}", size=9, color=muted, align="right")
    if invoice.branch:
        c.text(553, 736, f"Branch: {invoice.branch.name}", size=9, color=muted, align="right")

    y = min(y, 718) - 8
    c.line(42, y, 553, y)
    y -= 18

    # Billed to box
    c.rect(42, y - 48, 511, 56, color=(0.97, 0.97, 0.98))
    c.text(52, y - 6, "BILLED TO", size=8, bold=True, color=muted)
    c.text(52, y - 20, f"{member.name} ({member.code})", size=10, bold=True)
    c.text(52, y - 34, member.phone, size=9, color=muted)
    if invoice.member_gstin:
        c.text(543, y - 20, f"Member GSTIN: {invoice.member_gstin}", size=9, color=muted, align="right")
    y -= 66

    # Items header
    c.text(42, y, "DESCRIPTION", size=8, bold=True, color=muted)
    c.text(553, y, "AMOUNT", size=8, bold=True, color=muted, align="right")
    y -= 7
    c.line(42, y, 553, y, width=0.9, color=(0.75, 0.75, 0.78))
    y -= 16
    c.y = y

    for item in invoice.lines.all():
        desc_lines = _wrap(item.description, 56)
        c.ensure_space(len(desc_lines) * 14 + 10)
        for idx, dl in enumerate(desc_lines):
            c.text(42, c.y, dl, size=10)
            if idx == 0:
                c.text(553, c.y, _money(item.amount), size=10, bold=True, align="right")
            c.y -= 14
        c.line(42, c.y + 4, 553, c.y + 4, width=0.4, color=(0.91, 0.91, 0.93))
        c.y -= 6

    c.ensure_space(140)
    c.y -= 6
    x_label = 365

    def summary_row(label, val, bold=False, color=(0.09, 0.09, 0.11)):
        c.text(x_label, c.y, label, size=10, bold=bold, color=color)
        c.text(553, c.y, val, size=10, bold=bold, align="right", color=color)
        c.y -= 15

    summary_row("Gross", _money(invoice.gross), color=muted)
    if invoice.discount > 0:
        note = f" ({invoice.discount_note})" if invoice.discount_note else ""
        summary_row(f"Discount{note}"[:24], _money(-invoice.discount), color=muted)
    if invoice.kind == invoice.TAX_INVOICE:
        rate = float(invoice.gst_rate)
        summary_row("Taxable value", _money(invoice.taxable), color=muted)
        if invoice.is_igst:
            summary_row(f"IGST {rate:g}%", _money(invoice.igst), color=muted)
        else:
            summary_row(f"CGST {rate / 2:g}%", _money(invoice.cgst), color=muted)
            summary_row(f"SGST {rate / 2:g}%", _money(invoice.sgst), color=muted)

    c.line(x_label, c.y + 8, 553, c.y + 8, width=1.0, color=(0.2, 0.2, 0.25))
    summary_row("Total", _money(invoice.total), bold=True)
    summary_row("Paid", _money(invoice.paid), color=muted)
    if invoice.credited > 0:
        summary_row("Credit notes", _money(-invoice.credited), color=muted)
    bal = invoice.balance
    bal_col = (0.75, 0.07, 0.22) if bal > 0 else (0.04, 0.50, 0.30)
    summary_row("Balance due" if bal > 0 else "Balance (Settled)", _money(bal), bold=True, color=bal_col)

    payments = list(invoice.payments.select_related("received_by").all())
    if payments:
        c.ensure_space(40 + len(payments) * 14)
        c.y -= 10
        c.text(42, c.y, "PAYMENTS", size=8, bold=True, color=muted)
        c.y -= 14
        for p in payments:
            c.ensure_space(16)
            ref = f" ({p.reference})" if p.reference else ""
            by = f" - {p.received_by.display_name}" if p.received_by else ""
            c.text(42, c.y, f"{p.date:%d %b %Y} | {p.get_mode_display()}{ref}{by}"[:74], size=9, color=muted)
            c.text(553, c.y, _money(p.amount), size=9, align="right")
            c.y -= 13

    credit_notes = list(invoice.credit_notes.all())
    if credit_notes:
        c.ensure_space(40 + len(credit_notes) * 14)
        c.y -= 8
        c.text(42, c.y, "CREDIT NOTES", size=8, bold=True, color=muted)
        c.y -= 14
        for cn in credit_notes:
            c.ensure_space(16)
            c.text(42, c.y, f"{cn.number} | {cn.date:%d %b %Y} | {cn.reason}"[:74], size=9, color=muted)
            c.text(553, c.y, _money(-cn.amount), size=9, align="right")
            c.y -= 13

    c.y -= 14
    c.text(42, max(36, c.y), f"Thank you for choosing {gym.name}. Generated by Gymora.", size=8, color=muted)
    return c.build()
