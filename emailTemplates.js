const LOGO_URL =
  process.env.SCHOOL_LOGO_URL ||
  'https://res.cloudinary.com/lt9jej2p/image/upload/v1795841230/scholar-school-email-banner-logo.jpg';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatIst(date = new Date()) {
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata'
    }).format(date)} IST`;
  } catch {
    return date.toISOString();
  }
}

/** Builds the school-facing enquiry notification from validated server-side fields only. */
export function buildEnquiryEmailHtml({ id, parentName, phone, email, grade, source, message }) {
  const rows = [
    ['Reference ID', id || '—'],
    ['Parent / Guardian Name', parentName || '—'],
    ['Phone Number', phone || '—'],
    ['Email', email || 'Not provided'],
    ['Grade Applying For', grade || '—'],
    ['Message / Boarding / Visit Date', message || 'None']
  ];

  const tableRows = rows
    .map(
      ([label, val], idx) => `
        <tr style="background-color: ${idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'};">
          <td style="padding: 12px 16px; border: 1px solid #E2E8F0; font-weight: 700; color: #1B365D; width: 38%; font-size: 14px;">${escapeHtml(label)}</td>
          <td style="padding: 12px 16px; border: 1px solid #E2E8F0; color: #334155; font-size: 14px;">${escapeHtml(val)}</td>
        </tr>`
    )
    .join('');

  return `
<!DOCTYPE html>
<html>
  <body style="margin: 0; padding: 24px; background-color: #F4F6F9; font-family: Arial, Helvetica, sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 620px; margin: 0 auto; background-color: #FFFFFF; border-radius: 16px; overflow: hidden; border: 1px solid #E2E8F0;">
      <tr>
        <td style="padding: 20px 28px 16px; text-align: center; border-bottom: 3px solid #1B365D;">
          <img src="${escapeHtml(LOGO_URL)}" alt="The Scholar School" style="max-width: 100%; max-height: 76px; width: auto;" />
        </td>
      </tr>
      <tr>
        <td style="background-color: #1B365D; padding: 16px 28px; text-align: center;">
          <h2 style="margin: 0; color: #FFFFFF; font-size: 19px;">${escapeHtml(source || 'New Admission Inquiry')}</h2>
          <p style="margin: 4px 0 0; color: #CBD5E1; font-size: 12px;">Bahour - Villianur Main Road, Korkadu, Puducherry</p>
        </td>
      </tr>
      <tr>
        <td style="padding: 24px 28px;">
          <p style="margin: 0 0 16px; color: #334155; font-size: 14px;">A parent has submitted an inquiry through the website.</p>
          <p style="margin: 0 0 16px; color: #1B365D; font-size: 14px; font-weight: 700;">Submitted: ${escapeHtml(formatIst())}</p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse: collapse; width: 100%;">
            ${tableRows}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();
}

export function buildOtpEmailHtml({ email, otp }) {
  return `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 16px;">
      <h2 style="margin: 0 0 8px; color: #1B365D; font-size: 20px;">Password Reset Verification</h2>
      <p style="margin: 0 0 18px; color: #475569; font-size: 14px; line-height: 1.5;">
        Use the one-time password (OTP) below to reset your password for <strong>${escapeHtml(email)}</strong>.
      </p>
      <div style="background: #1B365D; color: #FFFFFF; font-size: 28px; font-weight: 700; letter-spacing: 8px; text-align: center; padding: 16px; border-radius: 12px; margin-bottom: 16px;">${escapeHtml(otp)}</div>
      <p style="margin: 0; color: #DC2626; font-size: 13px; font-weight: 600;">This OTP expires in 3 minutes. Do not share this code with anyone.</p>
    </div>`;
}
