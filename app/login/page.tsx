export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return <main style={{ maxWidth: 420, margin: "12vh auto", padding: 24, fontFamily: "system-ui, sans-serif" }}>
    <h1>Pi Web Seeker</h1>
    <p>请输入访问令牌 / Enter your access token</p>
    <p>HTTP 连接不加密令牌，请使用 HTTPS。 / HTTP does not encrypt tokens; use HTTPS.</p>
    {error && <p role="alert">令牌无效，请重试。 / Invalid token. Please try again.</p>}
    <form method="post" action="/api/access-login">
      <label htmlFor="access-token">访问令牌 / Access token</label>
      <input id="access-token" name="token" type="password" required autoComplete="current-password" style={{ display: "block", width: "100%", margin: "12px 0", padding: 8 }} />
      <button type="submit">登录 / Sign in</button>
    </form>
  </main>;
}
