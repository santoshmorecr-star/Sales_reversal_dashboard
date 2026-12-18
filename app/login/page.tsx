"use client";

import { useState } from "react";

export default function Login() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      window.location.href = "/";
    } else {
      setError("Wrong password. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="loginwrap">
      <form className="logincard" onSubmit={submit}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="logo-login" src="/logo.png" alt="ConnectReseller" width={181} height={44} />
        <h1>Sales reversals</h1>
        <p className="sub">Enter the password to open the dashboard.</p>
        <label htmlFor="pw">Password</label>
        <input id="pw" type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <div className="loginerr" role="alert">{error}</div>}
        <button className="btn primary" type="submit" disabled={busy || !password}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </main>
  );
}
