export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    throw new Error('RESEND_API_KEY is missing in .env')
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'PortfolioIQ <onboarding@resend.dev>',
      to,
      subject: 'Reset your PortfolioIQ password',
      html: `
        <p>Click the button below to reset your PortfolioIQ password. This link is valid for 30 minutes.</p>
        <p><a href="${resetUrl}" style="background:#2868e8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Reset password</a></p>
        <p>Or copy this link:<br>${resetUrl}</p>
        <p>If you did not ask for this, you can ignore this email.</p>
      `,
    }),
  })

  if (!response.ok) {
    throw new Error(`Resend failed: ${response.status} ${await response.text()}`)
  }
}
export async function sendWorkspaceInviteEmail(
  to: string,
  inviteUrl: string,
  companyName: string,
  role: string,
): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.info('WORKSPACE INVITATION LINK (development):', inviteUrl)
      return false
    }
    throw new Error('RESEND_API_KEY is missing in production')
  }

  const safeCompany = companyName.replace(/[&<>"']/g, '')
  const safeRole = role.replace(/[&<>"']/g, '')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL || 'PortfolioIQ <onboarding@resend.dev>',
      to,
      subject: `You are invited to ${safeCompany}`,
      html: `
        <p>You have been invited to join <strong>${safeCompany}</strong> as a <strong>${safeRole}</strong>.</p>
        <p><a href="${inviteUrl}" style="background:#2868e8;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;">Accept invitation</a></p>
        <p>This one-time link expires in 7 days.</p>
      `,
    }),
  })

  if (!response.ok) {
    throw new Error(`Resend invitation failed: ${response.status} ${await response.text()}`)
  }
  return true
}
