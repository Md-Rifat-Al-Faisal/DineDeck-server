import { env } from "../config/env.js";

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const EMAIL_TIMEOUT_MS = 6000;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBdt(amount) {
  const num = Number(amount || 0);
  return `৳${num.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })} BDT`;
}

function formatEventDate(rawDate) {
  if (!rawDate) {
    return "Scheduled Date";
  }
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) {
    return String(rawDate);
  }
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "long",
    timeZone: "Asia/Dhaka",
  }).format(parsed);
}

function renderEmailShell({ badge, heading, greeting, intro, rows, notice, ctaLabel, ctaUrl }) {
  const rowsHtml = rows
    .map(
      ({ label, value }) => `
        <tr>
          <td style="padding:10px 12px;border-bottom:1px solid #f1ece6;color:#6b7280;font-size:14px;width:42%;">${escapeHtml(label)}</td>
          <td style="padding:10px 12px;border-bottom:1px solid #f1ece6;color:#111827;font-size:14px;font-weight:600;text-align:right;">${escapeHtml(value)}</td>
        </tr>`
    )
    .join("");

  const noticeHtml = notice
    ? `<div style="margin:18px 0 0;padding:14px 16px;background:#fff7ed;border-left:4px solid #c2410c;border-radius:6px;color:#7c2d12;font-size:14px;line-height:1.55;">${escapeHtml(notice)}</div>`
    : "";

  const ctaHtml =
    ctaLabel && ctaUrl
      ? `<div style="margin:24px 0 8px;">
          <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:11px 20px;background:#c2410c;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">${escapeHtml(ctaLabel)}</a>
        </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
  <body style="margin:0;padding:24px 12px;background:#f9f6f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #ebe5de;border-radius:12px;overflow:hidden;">
      <div style="padding:20px 24px;background:#1c1917;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#fdba74;font-weight:700;">DineDeck Catering</div>
        <div style="margin-top:6px;font-size:20px;font-weight:700;">${escapeHtml(heading)}</div>
      </div>
      <div style="padding:24px;">
        <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#ffedd5;color:#9a3412;font-size:12px;font-weight:700;margin-bottom:14px;">${escapeHtml(badge)}</div>
        <p style="margin:0 0 10px;color:#111827;font-size:15px;">${escapeHtml(greeting)}</p>
        <p style="margin:0 0 18px;color:#4b5563;font-size:14px;line-height:1.6;">${escapeHtml(intro)}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;background:#fcfaf8;border:1px solid #f1ece6;border-radius:8px;overflow:hidden;">
          ${rowsHtml}
        </table>
        ${noticeHtml}
        ${ctaHtml}
      </div>
      <div style="padding:14px 24px;background:#faf7f4;border-top:1px solid #f1ece6;color:#9ca3af;font-size:12px;text-align:center;">
        DineDeck Fixed-Price Catering Platform
      </div>
    </div>
  </body>
</html>`;
}

export function buildCustomerBookingCreatedEmail({
  customerName,
  bookingId,
  packageName,
  eventDate,
  guestCount,
  totalAmount,
}) {
  const pkg = packageName || "Catering Package";
  const dateLabel = formatEventDate(eventDate);
  const totalLabel = formatBdt(totalAmount);
  const ctaUrl = bookingId
    ? `${env.clientUrl}/dashboard/customer/bookings/${bookingId}`
    : `${env.clientUrl}/dashboard/customer/bookings`;

  return {
    subject: `Booking Request Submitted — ${pkg} | DineDeck`,
    html: renderEmailShell({
      badge: "Awaiting Caterer Confirmation",
      heading: "Booking Request Confirmation",
      greeting: `Hi ${customerName || "Valued Customer"},`,
      intro:
        "Your fixed-price catering booking request has been submitted on DineDeck and sent to the catering manager for review.",
      rows: [
        { label: "Package", value: pkg },
        { label: "Event Date", value: dateLabel },
        { label: "Guests", value: `${guestCount} guests` },
        { label: "Fixed Total", value: totalLabel },
        { label: "Status", value: "Pending Confirmation" },
      ],
      notice:
        "No advance deposit is required. Full SSLCommerz payment unlocks only after your catering service is marked completed.",
      ctaLabel: "View Booking in Dashboard",
      ctaUrl,
    }),
  };
}

export function buildManagerNewBookingEmail({
  managerName,
  customerName,
  bookingId,
  packageName,
  eventDate,
  guestCount,
  totalAmount,
}) {
  const pkg = packageName || "Catering Package";
  const dateLabel = formatEventDate(eventDate);
  const totalLabel = formatBdt(totalAmount);

  return {
    subject: `New Catering Booking Alert — ${pkg} (${guestCount} Guests)`,
    html: renderEmailShell({
      badge: "Action Required",
      heading: "New Catering Booking Request",
      greeting: `Hello ${managerName || "Catering Partner"},`,
      intro: `${customerName || "A DineDeck customer"} submitted a new fixed-price booking request for your package.`,
      rows: [
        { label: "Package", value: pkg },
        { label: "Customer", value: customerName || "DineDeck Customer" },
        { label: "Event Date", value: dateLabel },
        { label: "Guests", value: `${guestCount} guests` },
        { label: "Fixed Total", value: totalLabel },
        ...(bookingId ? [{ label: "Booking Ref", value: bookingId }] : []),
      ],
      notice:
        "Please review and accept or decline this request from your Manager Requests dashboard.",
      ctaLabel: "Respond to Request",
      ctaUrl: `${env.clientUrl}/dashboard/manager/requests`,
    }),
  };
}

export function buildBookingDecisionEmail({
  customerName,
  bookingId,
  packageName,
  eventDate,
  guestCount,
  totalAmount,
  status,
  note,
}) {
  const isConfirmed = status === "confirmed";
  const pkg = packageName || "Catering Package";
  const dateLabel = formatEventDate(eventDate);
  const totalLabel = formatBdt(totalAmount);
  const statusLabel = isConfirmed ? "Confirmed" : "Rejected";
  const ctaUrl = bookingId
    ? `${env.clientUrl}/dashboard/customer/bookings/${bookingId}`
    : `${env.clientUrl}/dashboard/customer/bookings`;

  const cleanNote = typeof note === "string" ? note.trim() : "";
  const rows = [
    { label: "Package", value: pkg },
    { label: "Booking Status", value: statusLabel },
    { label: "Event Date", value: dateLabel },
    ...(guestCount ? [{ label: "Guests", value: `${guestCount} guests` }] : []),
    { label: "Fixed Total", value: totalLabel },
    ...(cleanNote ? [{ label: "Manager Note", value: cleanNote }] : []),
  ];

  const notice = isConfirmed
    ? "Your approved booking summary PDF is ready in your dashboard! Open your booking details page anytime to download or print your official summary PDF."
    : cleanNote
      ? `Manager note: ${cleanNote}`
      : "You can browse other available fixed-price catering packages on DineDeck anytime.";

  return {
    subject: isConfirmed
      ? `Booking Confirmed — ${pkg} | DineDeck`
      : `Booking Update (${statusLabel}) — ${pkg} | DineDeck`,
    html: renderEmailShell({
      badge: isConfirmed ? "Booking Approved" : "Booking Declined",
      heading: isConfirmed
        ? "Your Catering Booking Is Confirmed"
        : "Update on Your Booking Request",
      greeting: `Hi ${customerName || "Valued Customer"},`,
      intro: isConfirmed
        ? `Great news! The catering manager has accepted your booking request for "${pkg}".`
        : `Thank you for choosing DineDeck. Unfortunately, the catering manager could not accept your booking request for "${pkg}".`,
      rows,
      notice,
      ctaLabel: isConfirmed
        ? "Open Dashboard & Download Summary PDF"
        : "View Booking Details",
      ctaUrl,
    }),
  };
}

export function buildCustomerPaymentReceiptEmail({
  customerName,
  bookingId,
  transactionId,
  amount,
  packageName,
}) {
  const pkg = packageName || "Catering Service";
  const totalLabel = formatBdt(amount);
  const ctaUrl = bookingId
    ? `${env.clientUrl}/dashboard/customer/bookings/${bookingId}`
    : `${env.clientUrl}/dashboard/customer/payments`;

  return {
    subject: `Payment Receipt (${transactionId}) — ${pkg} | DineDeck`,
    html: renderEmailShell({
      badge: "Payment Verified",
      heading: "DineDeck Payment Receipt",
      greeting: `Hi ${customerName || "Valued Customer"},`,
      intro:
        "Your post-completion SSLCommerz payment has been verified and settled.",
      rows: [
        { label: "Transaction ID", value: transactionId },
        { label: "Package", value: pkg },
        { label: "Amount Paid", value: totalLabel },
        { label: "Payment Method", value: "SSLCommerz" },
        { label: "Settlement Status", value: "Paid" },
      ],
      notice:
        "Thank you for celebrating with DineDeck! You can now leave a verified rating and review from your booking page.",
      ctaLabel: "View Receipt & Leave a Review",
      ctaUrl,
    }),
  };
}

export function buildManagerPaymentSettledEmail({
  managerName,
  customerName,
  transactionId,
  amount,
  packageName,
}) {
  const pkg = packageName || "Catering Service";
  const totalLabel = formatBdt(amount);

  return {
    subject: `Settlement Complete (${transactionId}) — ${totalLabel} | DineDeck`,
    html: renderEmailShell({
      badge: "Settlement Complete",
      heading: "Customer Payment Settled",
      greeting: `Hello ${managerName || "Catering Partner"},`,
      intro:
        "SSLCommerz verification succeeded and full settlement for your completed catering event is now recorded.",
      rows: [
        { label: "Transaction ID", value: transactionId },
        { label: "Package", value: pkg },
        { label: "Customer", value: customerName || "DineDeck Customer" },
        { label: "Settled Amount", value: totalLabel },
        { label: "Status", value: "Paid & Verified" },
      ],
      ctaLabel: "Open Manager Payments",
      ctaUrl: `${env.clientUrl}/dashboard/manager/payments`,
    }),
  };
}

export async function sendEmail({ to, subject, html, text }) {
  if (!env.resendApiKey) {
    return { skipped: true };
  }

  const recipients = (Array.isArray(to) ? to : [to])
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean);

  if (!recipients.length || !subject || !html) {
    return { skipped: true };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.emailFrom,
        to: recipients,
        subject,
        html,
        ...(text ? { text } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return { skipped: false, ok: false, status: response.status };
    }

    const payload = await response.json().catch(() => ({}));
    return { skipped: false, ok: true, id: payload?.id || "" };
  } catch {
    return { skipped: false, ok: false };
  } finally {
    clearTimeout(timeoutId);
  }
}
