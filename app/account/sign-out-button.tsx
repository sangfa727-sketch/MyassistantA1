"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "../../lib/auth/client";

export default function SignOutButton() {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const router=useRouter();
  async function signOut() {
    setBusy(true); setError("");
    try { const result = await authClient.signOut(); if (result.error) throw new Error(result.error.message || "Sign out failed."); router.replace("/auth/sign-in"); router.refresh(); }
    catch { setError("အကောင့်မှထွက်ရန် မအောင်မြင်ပါ။ ထပ်ကြိုးစားပါ။"); }
    finally { setBusy(false); }
  }
  return <div><button type="button" onClick={signOut} disabled={busy} className="rounded-xl bg-indigo-500 px-4 py-2 text-sm disabled:opacity-50">{busy?"လုပ်ဆောင်နေသည်…":"အကောင့်မှထွက်ရန်"}</button>{error&&<p role="alert" className="mt-2 text-sm text-rose-300">{error}</p>}</div>;
}
