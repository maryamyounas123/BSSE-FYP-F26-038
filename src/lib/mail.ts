import nodemailer from 'nodemailer'

function getTransporter() {
  const user = process.env.SMTP_USER?.trim()
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, '')
  if (!user || !pass) return null

  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user, pass },
  })
}

async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  const transporter = getTransporter()
  if (transporter) {
    await transporter.sendMail({
      from: process.env.SMTP_FROM || `PortfolioIQ <${process.env.SMTP_USER}>`,
      to,
      subject,
      html,
    })
    return true
  }

  const apiKey = process.env.RESEND_API_KEY
  if (apiKey) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL || 'PortfolioIQ <onboarding@resend.dev>',
        to,
        subject,
        html,
      }),
    })
    if (!response.ok) {
      throw new Error(`Resend failed: ${response.status} ${await response.text()}`)
    }
    return true
  }

  return false
}

export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  const sent = await sendEmail(
    to,
    'Reset your PortfolioIQ password',
    `
      <p>Click the button below to reset your PortfolioIQ password. This link is valid for 30 minutes.</p>
      <p><a href="${resetUrl}" style="background:#2868e8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">Reset password</a></p>
      <p>Or copy this link:<br>${resetUrl}</p>
      <p>If you did not ask for this, you can ignore this email.</p>
    `,
  )
  if (!sent) {
    throw new Error('Configure SMTP_USER and SMTP_PASS in .env.local to send emails.')
  }
}

export async function sendWorkspaceInviteEmail(
  to: string,
  loginUrl: string,
  companyName: string,
  role: string,
  userName?: string,
): Promise<boolean> {
  const safeCompany = companyName.replace(/[&<>"']/g, '')
  const safeRole = role.replace(/[&<>"']/g, '')
  const safeName = (userName || to).replace(/[&<>"']/g, '')
  const safeEmail = to.replace(/[&<>"']/g, '')

  const sent = await sendEmail(
    to,
    `You are invited to ${safeCompany} on PortfolioIQ`,
    `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e8edf4;border-radius:10px;">
        <h2 style="color:#102a55;margin-top:0;">Welcome to ${safeCompany}</h2>
        <p style="color:#3b4f70;">Hi <strong>${safeName}</strong>,</p>
        <p style="color:#3b4f70;">Your administrator has created your PortfolioIQ account with the role <strong>${safeRole}</strong>.</p>
        <div style="background:#f7f9fc;padding:12px 14px;border-radius:8px;margin:16px 0;color:#102a55;font-size:14px;">
          <p style="margin:4px 0;"><strong>Login Email:</strong> ${safeEmail}</p>
          <p style="margin:4px 0;"><strong>Assigned Role:</strong> ${safeRole}</p>
          <p style="margin:4px 0;color:#71809a;font-size:12px;">Use the initial password shared by your administrator to sign in.</p>
        </div>
        <p style="margin:20px 0;">
          <a href="${loginUrl}" style="background:#2868e8;color:#fff;padding:11px 20px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block;">
            Go to Login Screen
          </a>
        </p>
        <p style="color:#71809a;font-size:12px;">Or copy this link: ${loginUrl}</p>
      </div>
    `,
  )

  if (!sent) {
    console.info('WORKSPACE LOGIN LINK (SMTP not configured):', loginUrl)
  }
  return sent
}