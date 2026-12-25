const { trackLinks, addOpenPixel } = require("../utils/emailTracking");
/**
 * emailService.js
 *
 * Sends transactional emails via Nodemailer (SMTP).
 *
 * Configuration (all in .env):
 *   SMTP_HOST     – SMTP server hostname  (default: smtp.gmail.com)
 *   SMTP_PORT     – SMTP port             (default: 587)
 *   SMTP_SECURE   – "true" for TLS/465    (default: false → STARTTLS)
 *   SMTP_USER     – SMTP login / sender address
 *   SMTP_PASS     – SMTP password / app-password
 *   EMAIL_USER    – legacy alias for SMTP_USER
 *   EMAIL_PASS    – legacy alias for SMTP_PASS
 *   EMAIL_FROM    – Friendly "From" header  (default: "SalesForge Notifications <EMAIL_USER>")
 *
 * The Resend fallback has been removed; if you later want Resend set RESEND_API_KEY
 * and re-introduce it here. For now Gmail SMTP (App Password) is the active transport.
 */

const nodemailer = require("nodemailer");
const { cleanMailText } = require("../utils/mailText");
const { fillSenderName, fillLeadPlaceholders, dedupeClosing } = require("../utils/placeholders");
const { extractUrls, sanitizeDraftLinks, linkifyEscapedHtml } = require("../utils/draftLinks");
const { appendUnsubscribeFooter } = require("./suppressionService");
const {
  personalizeCampaignEmail,
} = require("./aiEmailService");

let _transporter = null;

/**
 * Returns (and lazily creates) the shared Nodemailer transporter.
 * Returns null if SMTP credentials are not configured.
 */
const getTransporter = () => {
  const user = process.env.SMTP_USER || process.env.EMAIL_USER;
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS;

  if (!user || !pass) {
    return null;
  }

  if (!_transporter) {
    _transporter = nodemailer.createTransport({
      host:   process.env.SMTP_HOST   || "smtp.gmail.com",
      port:   parseInt(process.env.SMTP_PORT || "587", 10),
      secure: process.env.SMTP_SECURE === "true", // true → TLS (port 465), false → STARTTLS (587)
      auth: {
        user,
        pass,
      },
      // Prevent connection pool exhaustion on slow networks
      pool:             true,
      maxConnections:   5,
      maxMessages:      100,
      rateDelta:        1000,
      rateLimit:        5,
    });
  }

  return _transporter;
};

/**
 * Sends an email using Nodemailer / SMTP.
 *
 * @param {object} opts
 * @param {string}  opts.to         – Recipient email address
 * @param {string}  opts.subject    – Email subject line
 * @param {string}  opts.html       – HTML body
 * @param {string} [opts.text]      – Plain-text fallback (recommended)
 * @returns {Promise<boolean>} true if accepted by the SMTP server, false otherwise
 */
const send = async ({ to, subject, html, text, returnMessageId = false, onInfo }) => {
  const transporter = getTransporter();

  if (!transporter) {
    console.warn("[EmailService] SMTP not configured (SMTP_USER / SMTP_PASS missing). Skipping email to:", to);
    return false;
  }

  const sender = process.env.SMTP_USER || process.env.EMAIL_USER;
  const from = process.env.EMAIL_FROM ||
    `"SalesForge Notifications" <${sender}>`;

  const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
  const unsubMatch = String(html || "").match(/href="(https?:\/\/[^"]+\/unsubscribe\?token=[^"]+)"/i);
  const listUnsubscribeUrl = (unsubMatch && unsubMatch[1]) || `${frontendUrl}/notifications-prefs`;

  try {
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      html,
      text: text || subject,
      // Reply-To avoids no-reply pattern which raises spam score
      replyTo: process.env.EMAIL_REPLY_TO || sender,
      headers: {
        // List-Unsubscribe is required by Gmail/Yahoo for bulk senders
        "List-Unsubscribe":      `<${listUnsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        // Unique message ID prevents deduplication false-positives
        "X-Entity-Ref-ID": `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    });

    console.log(`[EmailService] Email sent to ${to} | messageId: ${info.messageId}`);
    if (typeof onInfo === "function") {
      try {
        onInfo(info);
      } catch (_) {
        /* never block sending */
      }
    }
    return returnMessageId ? { sent: true, messageId: info.messageId, subject } : true;
  } catch (err) {
    console.error("[EmailService] Failed to send email via SMTP:", err.message || err);
    return false;
  }
};

/**
 * Sends a basic notification email (backward-compatible wrapper).
 *
 * @param {string} to      – Recipient email address
 * @param {string} subject – Email subject
 * @param {string} text    – Plaintext body
 * @returns {Promise<boolean>} true if sent, false otherwise
 */
const sendNotificationEmail = async (to, subject, text) => {
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${subject}</title>
</head>
<body style="font-family: sans-serif; color: #333; line-height: 1.5;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <h2 style="color: #17AA97;">SalesForge Notification</h2>
    <p>${text.replace(/\n/g, "<br>")}</p>
    <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
    <p style="font-size: 12px; color: #999;">You received this because you enabled email notifications in SalesForge.</p>
  </div>
</body>
</html>`;
  return send({ to, subject, html, text });
};

/**
 * Verifies the SMTP connection.  Useful for health-checks and startup diagnostics.
 * @returns {Promise<boolean>}
 */
const verifyConnection = async () => {
  const transporter = getTransporter();
  if (!transporter) return false;
  try {
    await transporter.verify();
    console.log("[EmailService] SMTP connection verified successfully.");
    return true;
  } catch (err) {
    console.error("[EmailService] SMTP connection verification failed:", err.message || err);
    return false;
  }
};
/**
 * Sends a campaign email to a lead.
 *
 * @param {object} opts
 * @param {object} opts.lead
 * @param {object} opts.campaign
 * @param {object} opts.enrollment
 * @returns {Promise<boolean>}
 */
const sendCampaignEmail = async ({ lead, campaign, enrollment, onError, onSent, messageId }) => {
const recipientEmail = lead?.email || enrollment?.email;

if (!recipientEmail) {
  const msg = "Recipient email missing";
  console.warn("[EmailService] Campaign email skipped: recipient email missing.");
  if (typeof onError === "function") onError(msg);
  return false;
}

if (lead?.doNotContact) {
  const msg = "Recipient is marked Do Not Contact";
  console.warn("[EmailService] Campaign email skipped: lead marked Do Not Contact:", recipientEmail);
  if (typeof onError === "function") onError(msg);
  return false;
}

try {
const audience = campaign?.conditions?.audience || {};
const audienceType = audience?.type || "all";
const audienceLabel = audience?.label || campaign?.name || "General Leads";
const currentStep = Array.isArray(enrollment?.steps)
? enrollment.steps[enrollment.currentStep]
: null;

const approvedAction = Array.isArray(campaign?.actions)
  ? campaign.actions.find((action) => action?.type === "SEND_EMAIL") || campaign.actions[0]
  : null;

const campaignStep = Array.isArray(campaign?.conditions?.steps)
  ? campaign.conditions.steps[enrollment?.currentStep || 0] || campaign.conditions.steps[0]
  : null;

const selectedDraft =
  currentStep?.subject && currentStep?.body
    ? { subject: currentStep.subject, body: currentStep.body }
    : campaignStep?.subject && campaignStep?.body
      ? { subject: campaignStep.subject, body: campaignStep.body }
      : approvedAction?.subject && approvedAction?.body
        ? { subject: approvedAction.subject, body: approvedAction.body }
        : null;

// The person who signs the email: the campaign owner (or EMAIL_SENDER_NAME if set).
let senderName = String(campaign?.user?.name || "").trim();
if (!senderName && campaign?.userId) {
  try {
    const { prisma } = require("../config/postgres");
    const owner = await prisma.user.findUnique({ where: { id: campaign.userId }, select: { name: true } });
    senderName = String(owner?.name || "").trim();
  } catch (_) {
    /* sender name stays empty */
  }
}
if (!senderName) senderName = String(process.env.EMAIL_SENDER_NAME || "").trim();

let generated;

// The owner approved this exact draft in Campaign Studio, so it is what gets sent (lead name/company and
// the sender name are filled in). Nothing is rewritten, so wording and links stay the same for every lead.
// Set personalizeWithAI: true on the campaign's SEND_EMAIL action to let Gemini rewrite it per lead instead.
const sendAsApproved = Boolean(selectedDraft) && approvedAction?.personalizeWithAI !== true;
if (sendAsApproved) {
  generated = {
    subject: fillLeadPlaceholders(selectedDraft.subject, lead),
    body: dedupeClosing(fillSenderName(fillLeadPlaceholders(selectedDraft.body, lead), senderName)),
  };
}

try {
  if (sendAsApproved) throw new Error("approved draft is sent as written");
  generated = await personalizeCampaignEmail({
    senderName,
    name: lead.name,
    company: lead.companyName,
    jobTitle: lead.jobTitle,
    industry: lead.industry,
    location: lead.location,
    leadStatus: lead.status,
    leadScore: lead.score,
    campaignName: campaign.name,
    campaignDescription: campaign.description,
    audienceLabel,
    audienceType,
    audienceContext: audience,
    selectedDraft,
    stepNumber: (enrollment.currentStep || 0) + 1,
  });
} catch (aiError) {
  if (!sendAsApproved) console.warn(
    "[EmailService] AI unavailable; using local template:",
    aiError.message || aiError
  );
}

const fillDraftPlaceholders = (text) => {
  const fullName = String(lead?.name || "there").trim();
  const firstName = fullName.split(/\s+/)[0] || "there";
  const lastName = fullName.split(/\s+/).slice(1).join(" ");
  const company = String(lead?.companyName || "your team").trim();
  return String(text || "")
    .replace(/\{\{\s*first_name\s*\}\}/gi, firstName)
    .replace(/\{\{\s*last_name\s*\}\}/gi, lastName)
    .replace(/\{\{\s*full_name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*company_name\s*\}\}/gi, company)
    .replace(/\{\{\s*company\s*\}\}/gi, company)
    .replace(/\{\{\s*email\s*\}\}/gi, String(recipientEmail || ""));
};

if ((!generated?.subject || !generated?.body) && selectedDraft?.subject && selectedDraft?.body) {
  generated = {
    subject: fillDraftPlaceholders(selectedDraft.subject),
    body: fillDraftPlaceholders(selectedDraft.body),
  };
} else if (generated?.body && selectedDraft?.body) {
  const draftUrls = String(selectedDraft.body).match(/https?:\/\/[^\s<>")']+/gi) || [];
  const missingUrls = draftUrls.filter((u) => !String(generated.body).includes(u));
  if (missingUrls.length) {
    generated = { ...generated, body: `${generated.body}\n\n${missingUrls.join("\n")}` };
  }
}

if (!generated?.subject || !generated?.body) {
  generated = buildFallbackCampaignEmail({ lead, campaign, selectedDraft, senderName });
  console.log("[EmailService] Using fallback email template for campaign preview/send.");
}

// Only links the campaign owner wrote (in the approved draft or the campaign description) may appear.
// Links from the approved draft must stay in the email, exactly as written.
{
  const draftUrls = extractUrls(selectedDraft?.body);
  const allowedUrls = [...new Set([...draftUrls, ...extractUrls(campaign?.description)])];
  generated.body = sanitizeDraftLinks(generated.body, allowedUrls, { required: draftUrls });
}

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&#39;");

// Clean once, so the HTML part, the plain-text part and the copy saved for the Inbox are identical.
generated = { ...generated, body: cleanMailText(generated.body) };
if (!generated.body) {
  throw new Error("Campaign email body is empty after cleanup");
}

const rawHtml = escapeHtml(generated.body).replace(/\r?\n/g, "<br>");
// Links in the body become signed click-tracking links (needs messageId from the caller).
const trackedBody = messageId
  ? trackLinks(rawHtml, { messageId, to: recipientEmail })
  : linkifyEscapedHtml(rawHtml);
const footerHtml = appendUnsubscribeFooter(trackedBody, {
  orgId: enrollment?.sequence?.orgId || campaign?.orgId || lead?.orgId || null,
  email: recipientEmail,
  leadId: lead?.id || enrollment?.leadId || null,
});
// Open-tracking pixel goes last so it is the final element of the email.
const htmlWithFooter = messageId
  ? addOpenPixel(footerHtml, { messageId, to: recipientEmail })
  : footerHtml;

let smtpMessageId = null;
const sentOk = await send({
  to: recipientEmail,
  subject: generated.subject,
  html: htmlWithFooter,
  text: generated.body,
  onInfo: (info) => {
    smtpMessageId = info?.messageId || null;
  },
});

if (!sentOk && typeof onError === "function") {
  onError("SMTP server rejected or failed to deliver email");
}

if (sentOk && typeof onSent === "function") {
  // Lets the caller save exactly what was sent (shown in the Inbox page).
  try {
    onSent({ subject: generated.subject, body: generated.body, smtpMessageId });
  } catch (_) {
    /* never block sending */
  }
}

return sentOk;

} catch (error) {
  const errMsg = error?.message || String(error);
  console.error("[EmailService] Campaign email send failed:", errMsg);
  if (typeof onError === "function") onError(errMsg);
  return false;

}
};
/**
 * Sends a one-to-one reply from the Inbox page (no tracking pixel, no bulk headers).
 * The reply is threaded with the lead's email through In-Reply-To / References.
 *
 * @param {object} opts
 * @param {string} opts.to          - Recipient (the person who replied)
 * @param {string} opts.subject     - Subject line (normally "Re: ...")
 * @param {string} opts.text        - Plain-text body typed by the user
 * @param {string} [opts.inReplyTo] - Message-ID of the email being answered
 * @returns {Promise<{ok: boolean, messageId?: string, error?: string}>}
 */
const sendReply = async ({ to, subject, text, inReplyTo }) => {
  const transporter = getTransporter();
  if (!transporter) {
    return { ok: false, error: "Email sending is not configured (SMTP_USER / SMTP_PASS missing)." };
  }
  const sender = process.env.SMTP_USER || process.env.EMAIL_USER;
  const from = process.env.EMAIL_FROM || `"SalesForge" <${sender}>`;
  const escapeHtml = (value) =>
    String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const html = `<div style="font-family:sans-serif;line-height:1.5;color:#222">${escapeHtml(text).replace(/\r?\n/g, "<br>")}</div>`;
  try {
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text,
      html,
      replyTo: process.env.EMAIL_REPLY_TO || sender,
      ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}),
    });
    return { ok: true, messageId: info.messageId };
  } catch (err) {
    console.error("[EmailService] Failed to send reply:", err.message || err);
    return { ok: false, error: err.message || "SMTP error" };
  }
};

function buildFallbackCampaignEmail({ lead = {}, campaign = {}, selectedDraft = null, senderName = "" } = {}) {
  const name = String(lead?.name || "").trim();
  const company = String(lead?.companyName || lead?.company || "").trim();
  const campaignName = String(campaign?.name || "our campaign").trim();
  const greeting = name ? "Hi " + name + "," : "Hello,";
  const context = company ? " at " + company : "";

  const subject = selectedDraft?.subject || ("Following up: " + campaignName);
  const body = selectedDraft?.body || [
    greeting,
    "",
    "I'm reaching out regarding " + campaignName + context + ".",
    "I'd be glad to share more information and learn whether this may be relevant to your team.",
    "",
    "Would you be open to a brief conversation?",
    "",
    "Best regards"
  ].join("\n");

  return { subject, body: fillSenderName(body, senderName) };
}

module.exports = {
  send,
  sendNotificationEmail,
  verifyConnection,
  sendCampaignEmail,
  sendReply,
  buildFallbackCampaignEmail,
};
