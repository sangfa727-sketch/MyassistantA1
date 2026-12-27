import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "../../lib/auth/server";
import SignOutButton from "./sign-out-button";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const { data: session, error } = await auth.getSession();
  if (error || !session?.user) redirect("/auth/sign-in");
  return <main className="min-h-screen bg-slate-950 px-5 py-10 text-white">
    <section className="mx-auto max-w-lg rounded-2xl border border-white/10 bg-white/5 p-6">
      <p className="text-sm text-indigo-300">MY ASSISTANT A1</p>
      <h1 className="mt-2 text-2xl font-semibold">အကောင့်အချက်အလက်</h1>
      <p className="mt-5 text-sm text-slate-400">အမည်</p><p>{session.user.name}</p>
      <p className="mt-4 text-sm text-slate-400">Email</p><p className="break-words">{session.user.email}</p>
      <p className="mt-4 text-xs text-slate-400">Email အတည်ပြုမှု: {session.user.emailVerified ? "အတည်ပြုပြီး" : "မအတည်ပြုရသေး"}</p>
      <div className="mt-7 flex gap-3"><SignOutButton/><Link href="/" className="rounded-xl border border-white/15 px-4 py-2 text-sm">A1 သို့ပြန်ရန်</Link></div>
    </section>
  </main>;
}
