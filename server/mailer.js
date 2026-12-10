'use strict';

const nodemailer = require('nodemailer');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isSmtpConfigured() {
  return Boolean(
    (process.env.SMTP_HOST || '').trim() &&
    (process.env.SMTP_USER || '').trim() &&
    (process.env.SMTP_PASS || '').trim()
  );
}

function getTransporter() {
  if (!isSmtpConfigured()) return null;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST.trim(),
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE || 'true').toLowerCase() === 'true',
    auth: {
      user: process.env.SMTP_USER.trim(),
      pass: process.env.SMTP_PASS.trim()
    }
  });
}

function buildEmailShell(title, subtitle, rowsHtml) {
  const firmName = escapeHtml(process.env.FIRM_NAME || 'Sharma & Associates, Chartered Accountants');
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background:#F8F7F4; padding:24px; color:#162A45;">
      <div style="max-width:600px; margin:0 auto; background:#FFFFFF; border:1px solid rgba(22,42,69,0.12); border-radius:6px; overflow:hidden;">
        <div style="background:#EFECE6; padding:20px 24px; border-bottom:1px solid rgba(22,42,69,0.12);">
          <div style="font-size:11px; text-transform:uppercase; letter-spacing:1.4px; color:#9A7B4F; font-weight:700;">${firmName}</div>
          <h2 style="margin:6px 0 4px; font-size:20px; color:#162A45;">${escapeHtml(title)}</h2>
          <div style="font-size:13px; color:#4A5568;">${escapeHtml(subtitle)}</div>
        </div>
        <div style="padding:22px 24px;">
          <table style="width:100%; border-collapse:collapse; font-size:14px;">
            ${rowsHtml}
          </table>
        </div>
        <div style="background:#EFECE6; padding:14px 24px; font-size:12px; color:#4A5568; border-top:1px solid rgba(22,42,69,0.12);">
          This notification was generated automatically from the firm website intake desk.
        </div>
      </div>
    </div>
  `;
}

function row(label, value) {
  return `
    <tr>
      <td style="padding:8px 0; border-bottom:1px solid rgba(22,42,69,0.08); width:160px; color:#4A5568; font-weight:600; vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:8px 0; border-bottom:1px solid rgba(22,42,69,0.08); color:#162A45; vertical-align:top;">${escapeHtml(value || '—')}</td>
    </tr>
  `;
}

async function sendInquiryNotification(inquiry) {
  const transporter = getTransporter();
  if (!transporter) {
    return { delivered: false, reason: 'SMTP not configured.' };
  }

  const officeEmail = process.env.OFFICE_EMAIL || 'office@sharmaassociates.in';
  const fromAddr = process.env.SMTP_FROM || process.env.SMTP_USER || officeEmail;

  const rowsHtml = [
    row('Reference ID', inquiry.refId),
    row('Client Name', inquiry.name),
    row('Organization', inquiry.org || 'Individual / Not specified'),
    row('Email', inquiry.email),
    row('Phone', inquiry.phone),
    row('Practice Area', inquiry.topic),
    row('Submitted At', inquiry.createdAt),
    row('Message', inquiry.message)
  ].join('');

  await transporter.sendMail({
    from: fromAddr,
    to: officeEmail,
    replyTo: inquiry.email,
    subject: `[Consultation Inquiry] ${inquiry.topic} — ${inquiry.name} (${inquiry.refId})`,
    text: `New Consultation Inquiry (${inquiry.refId})\nName: ${inquiry.name}\nOrg: ${inquiry.org || '-'}\nEmail: ${inquiry.email}\nPhone: ${inquiry.phone}\nPractice Area: ${inquiry.topic}\n\nMessage:\n${inquiry.message}`,
    html: buildEmailShell('New Consultation Inquiry', `Reference ${inquiry.refId}`, rowsHtml)
  });

  if (String(process.env.SEND_CLIENT_ACK || 'false').toLowerCase() === 'true') {
    const ackRows = [
      row('Reference ID', inquiry.refId),
      row('Practice Area', inquiry.topic),
      row('Office Hours', 'Monday – Saturday, 10:00 AM – 6:30 PM IST')
    ].join('');
    await transporter.sendMail({
      from: fromAddr,
      to: inquiry.email,
      subject: `Inquiry Received (${inquiry.refId}) — ${process.env.FIRM_NAME || 'Sharma & Associates'}`,
      text: `Dear ${inquiry.name},\n\nThank you for contacting ${process.env.FIRM_NAME || 'Sharma & Associates, Chartered Accountants'}. Your inquiry regarding ${inquiry.topic} has been logged under reference ${inquiry.refId}.\n\nOur office desk will respond during working hours (Mon-Sat, 10:00 AM - 6:30 PM IST).`,
      html: buildEmailShell(
        'Consultation Inquiry Recorded',
        `Dear ${inquiry.name}, we have received your message and will respond within one working day.`,
        ackRows
      )
    });
  }

  return { delivered: true };
}

async function sendApplicationNotification(application) {
  const transporter = getTransporter();
  if (!transporter) {
    return { delivered: false, reason: 'SMTP not configured.' };
  }

  const officeEmail = process.env.OFFICE_EMAIL || 'office@sharmaassociates.in';
  const fromAddr = process.env.SMTP_FROM || process.env.SMTP_USER || officeEmail;

  const rowsHtml = [
    row('Reference ID', application.refId),
    row('Applicant Name', application.name),
    row('Role', application.role),
    row('Email', application.email),
    row('Mobile', application.phone),
    row('ICAI Reg. No.', application.icai || 'Not provided'),
    row('Qualification', application.qualification),
    row('Submitted At', application.createdAt),
    row('Summary', application.note)
  ].join('');

  await transporter.sendMail({
    from: fromAddr,
    to: officeEmail,
    replyTo: application.email,
    subject: `[Careers] ${application.role} — ${application.name} (${application.refId})`,
    text: `New Career / Articleship Application (${application.refId})\nName: ${application.name}\nRole: ${application.role}\nEmail: ${application.email}\nMobile: ${application.phone}\nICAI Reg: ${application.icai || '-'}\nQualification: ${application.qualification}\n\nSummary:\n${application.note}`,
    html: buildEmailShell('New Articleship / Career Application', `Reference ${application.refId}`, rowsHtml)
  });

  return { delivered: true };
}

module.exports = {
  isSmtpConfigured,
  sendInquiryNotification,
  sendApplicationNotification
};
