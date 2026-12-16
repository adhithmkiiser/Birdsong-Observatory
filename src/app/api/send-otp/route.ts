import { NextRequest, NextResponse } from 'next/server';
import { authGuard } from '@/lib/authGuard';

export async function POST(request: NextRequest) {
  // Only authenticated Admins can dispatch welcome/OTP emails through this endpoint
  const { user, error: authError } = await authGuard(request, ['Admin']);
  if (authError || !user) {
    return NextResponse.json(
      { success: false, dispatched: false, message: authError || 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const { email, name, otpCode, isNewUser = false } = await request.json();

    if (!email || !otpCode) {
      return NextResponse.json(
        { success: false, dispatched: false, message: 'Missing email or OTP' },
        { status: 400 }
      );
    }

    const apiKey = (process.env.RESEND_API_KEY || '').trim().replace(/^['"]|['"]$/g, '');
    const fromEmail = (process.env.FROM_EMAIL || 'BirdSong Observatory <noreply@contact.birdsongobservatory.in>').trim();

    if (!apiKey) {
      return NextResponse.json(
        { success: false, dispatched: false, error: 'RESEND_API_KEY is not configured on the server.', message: 'RESEND_API_KEY is not configured on the server.' },
        { status: 503 }
      );
    }

    const subject = isNewUser
      ? 'Welcome to BirdSong Observatory - Your One-Time Temporary Password'
      : 'BirdSong Observatory - Password Reset One-Time Code';

    const safeName = String(name || 'User').replace(/[\r\n<>]/g, '');
    const safeOtp = String(otpCode).replace(/[^a-zA-Z0-9_-]/g, '');

    const textBody = `Dear ${safeName},

${isNewUser
        ? 'An account has been created for you on the IISER Tirupati BirdSong Observatory Platform.'
        : 'A password reset request was initiated for your BirdSong Observatory account.'
}
Website link: https://birdsong-observatory.onrender.com/

Your Temporary One-Time Password (OTP) is: ${safeOtp}

Please log in using your email (${email}) and this temporary password. Upon initial login, you will be required to set your new permanent password.

Best regards,
IISER Tirupati Bioacoustics Research Team
BirdSong Observatory System`.trim();

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        from: fromEmail,
        to: email,
        subject,
        text: textBody
      })
    });

    if (!res.ok) {
      const errorText = await res.text();
      let detail = errorText;
      try {
        const parsed = JSON.parse(errorText);
        detail = parsed?.message || parsed?.error || errorText;
      } catch {}
      throw new Error(detail);
    }

    return NextResponse.json({
      success: true,
      dispatched: true,
      message: 'OTP email dispatched successfully'
    });
  } catch (error: any) {
    console.error('Send OTP error:', error);
    const errMsg = error?.message || 'Failed to send OTP email';
    return NextResponse.json(
      { success: false, dispatched: false, error: errMsg, message: errMsg },
      { status: 500 }
    );
  }
}
