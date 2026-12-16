/**
 * BirdSong Observatory - Client-side email dispatcher
 * Sends OTP / welcome emails through the secure /api/send-otp server route.
 */

import { apiFetch } from '@/lib/apiClient';
import { User } from '@/types/database';

interface SendOTPEmailParams {
  email: string;
  name: string;
  otpCode: string;
  isNewUser?: boolean;
  currentUser?: (User & { sessionToken?: string }) | null;
}

export async function sendOneTimePasswordEmail({
  email,
  name,
  otpCode,
  isNewUser = false,
  currentUser
}: SendOTPEmailParams): Promise<{ success: boolean; dispatched: boolean; message: string }> {
  try {
    const data = await apiFetch(
      '/api/send-otp',
      {
        method: 'POST',
        body: JSON.stringify({ email, name, otpCode, isNewUser })
      },
      currentUser
    );

    return {
      success: Boolean(data?.success ?? true),
      dispatched: Boolean(data?.dispatched ?? true),
      message: data?.message || 'OTP email dispatched successfully'
    };
  } catch (err: any) {
    console.error('Email request error:', err);
    return {
      success: false,
      dispatched: false,
      message: err?.message || 'Email service unavailable'
    };
  }
}
