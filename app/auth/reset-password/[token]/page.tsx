import { redirect } from "next/navigation";

export default async function ResetPasswordTokenRedirect({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  redirect(`/auth/reset-password?token=${encodeURIComponent(token)}`);
}
