"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { authClient } from "../../../lib/auth/client";

type AuthResult = { data?: unknown; error?: { message?: string } | null };

function assertAuthSuccess(result: AuthResult) {
  if (result?.error) throw new Error(result.error.message || "လုပ်ဆောင်မှု မအောင်မြင်ပါ။");
}

function Form() {
  const { path } = useParams<{ path: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [verifyStep, setVerifyStep] = useState(false);
  const [otpStep, setOtpStep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const valid = ["sign-in", "sign-up", "forgot-password", "reset-password"].includes(path);
  const emailLocked = verifyStep || otpStep;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (path === "sign-up" && !verifyStep) {
        const result = await authClient.signUp.email({
          name: name.trim(),
          email: email.trim(),
          password,
        });
        assertAuthSuccess(result as AuthResult);
        setVerifyStep(true);
        setMessage("Email သို့ပို့ထားသော ၆ လုံး OTP ကုဒ်ကို ထည့်ပါ။");
      } else if (path === "sign-up" && verifyStep) {
        if (!/^\\d{6}$/.test(otp)) throw new Error("OTP ကုဒ် ၆ လုံး အတိအကျ ထည့်ပါ။");
        const result = await (authClient as any).emailOtp.verifyEmail({
          email: email.trim(),
          otp,
        });
        assertAuthSuccess(result);
        setVerifyStep(false);
        setMessage("Email အတည်ပြုပြီးပါပြီ။ ယခု အကောင့်ဝင်နိုင်ပါပြီ။");
      } else if (path === "sign-in") {
        const result = await authClient.signIn.email({
          email: email.trim(),
          password,
        });
        assertAuthSuccess(result as AuthResult);
        router.replace("/account");
        router.refresh();
      } else if (path === "forgot-password" && !otpStep) {
        const result = await (authClient as any).forgetPassword.emailOtp({
          email: email.trim(),
        });
        assertAuthSuccess(result);
        setOtpStep(true);
        setMessage("အကောင့်ရှိပါက Password reset OTP ကို Email ပို့ထားပါပြီ။ Email တစ်ခုတည်းကိုသာ အသုံးပြုပြီး ကုဒ်နှင့် စကားဝှက်အသစ် ထည့်ပါ။");
      } else if (path === "forgot-password" && otpStep) {
        if (!/^\\d{6}$/.test(otp)) throw new Error("OTP ကုဒ် ၆ လုံး အတိအကျ ထည့်ပါ။");
        if (password.length < 8) throw new Error("စကားဝှက် အနည်းဆုံး ၈ လုံး လိုအပ်ပါသည်။");
        if (password !== confirmPassword) throw new Error("စကားဝှက်နှစ်ခု မတူညီပါ။");
        const result = await (authClient as any).emailOtp.resetPassword({
          email: email.trim(),
          otp,
          password,
        });
        assertAuthSuccess(result);
        setOtpStep(false);
        setOtp("");
        setPassword("");
        setConfirmPassword("");
        setMessage("စကားဝှက်အသစ် သတ်မှတ်ပြီးပါပြီ။ အကောင့်ဝင်နိုင်ပါပြီ။");
      } else if (path === "reset-password") {
        const token = search.get("token");
        if (!token) throw new Error("Reset token မပါရှိပါ။ Reset link အသစ်တောင်းပါ။");
        if (password.length < 8) throw new Error("စကားဝှက် အနည်းဆုံး ၈ လုံး လိုအပ်ပါသည်။");
        if (password !== confirmPassword) throw new Error("စကားဝှက်နှစ်ခု မတူညီပါ။");
        const result = await authClient.resetPassword({ newPassword: password, token });
        assertAuthSuccess(result as AuthResult);
        setPassword("");
        setConfirmPassword("");
        setMessage("စကားဝှက်အသစ် သတ်မှတ်ပြီးပါပြီ။ အကောင့်ဝင်နိုင်ပါပြီ။");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "လုပ်ဆောင်မှု မအောင်မြင်ပါ။ ထပ်ကြိုးစားပါ။");
    } finally {
      setBusy(false);
    }
  }

  if (!valid) {
    return <main className="min-h-screen bg-slate-950 p-8 text-white">Auth စာမျက်နှာ မတွေ့ပါ။ <Link href="/">A1 သို့ပြန်ရန်</Link></main>;
  }

  const title = verifyStep
    ? "Email အတည်ပြုရန်"
    : otpStep
      ? "Password Reset အတည်ပြုရန်"
      : path === "sign-up"
        ? "အကောင့်အသစ်ဖွင့်ရန်"
        : path === "forgot-password"
          ? "စကားဝှက်ပြန်သတ်မှတ်ရန်"
          : path === "reset-password"
            ? "စကားဝှက်အသစ်ထားရန်"
            : "A1 အကောင့်ဝင်ရန်";

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-white">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-white/5 p-7">
        <Link href="/" className="text-sm text-indigo-300">← A1 သို့ပြန်ရန်</Link>
        <p className="mt-7 text-xs tracking-widest text-indigo-300">MY ASSISTANT A1</p>
        <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
        <form onSubmit={submit} className="mt-7 space-y-4">
          {path === "sign-up" && !verifyStep && (
            <label className="block text-sm">အမည်
              <input required autoComplete="name" value={name} onChange={event => setName(event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3" />
            </label>
          )}
          {!(path === "reset-password") && (
            <label className="block text-sm">Email
              <input type="email" required disabled={emailLocked} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3 disabled:opacity-60" />
            </label>
          )}
          {(verifyStep || otpStep) && (
            <label className="block text-sm">၆ လုံး Email OTP
              <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={otp} onChange={event => setOtp(event.target.value.replace(/\\D/g, "").slice(0, 6))} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3" />
            </label>
          )}
          {((path === "sign-in" || path === "sign-up" || path === "reset-password") && !verifyStep) && (
            <label className="block text-sm">စကားဝှက်
              <input type="password" minLength={8} required autoComplete={path === "sign-in" ? "current-password" : "new-password"} value={password} onChange={event => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3" />
            </label>
          )}
          {(otpStep || path === "reset-password") && (
            <>
              <label className="block text-sm">စကားဝှက်အသစ်
                <input type="password" minLength={8} required autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3" />
              </label>
              <label className="block text-sm">စကားဝှက်အသစ် ထပ်ထည့်ပါ
                <input type="password" minLength={8} required autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-white/15 bg-slate-900 p-3" />
              </label>
            </>
          )}
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          {message && <p role="status" className="text-sm text-emerald-300">{message}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-indigo-500 p-3 font-semibold disabled:opacity-50">
            {busy ? "လုပ်ဆောင်နေသည်…" : verifyStep ? "Email အတည်ပြုမည်" : otpStep ? "စကားဝှက်အသစ်သတ်မှတ်မည်" : path === "sign-up" ? "အကောင့်ဖွင့်မည်" : path === "forgot-password" ? "Reset OTP ပို့မည်" : path === "reset-password" ? "စကားဝှက်အသစ်သိမ်းမည်" : "အကောင့်ဝင်မည်"}
          </button>
        </form>
        <nav className="mt-5 flex flex-wrap gap-4 text-sm text-indigo-300">
          {path !== "sign-in" && <Link href="/auth/sign-in">အကောင့်ဝင်ရန်</Link>}
          {path !== "sign-up" && <Link href="/auth/sign-up">အကောင့်ဖွင့်ရန်</Link>}
          {path !== "forgot-password" && <Link href="/auth/forgot-password">စကားဝှက်မေ့နေပါသလား?</Link>}
        </nav>
      </section>
    </main>
  );
}

export default function AuthPage() {
  return <Suspense fallback={<main className="min-h-screen bg-slate-950" />}>
    <Form />
  </Suspense>;
}
