const endpoint = "https://graph.facebook.com/v25.0/17841456893636311/creator_marketplace_creators"

export async function discover(token, { query, country, username }) {
  async function request(params) {
    const url = new URL(endpoint)
    url.search = new URLSearchParams(params).toString()
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    })
    const body = await response.json()
    if (!response.ok || !Array.isArray(body.data)) {
      const error = new Error("Meta request failed")
      error.code = body.error?.code
      throw error
    }
    return body.data
  }
  if (username) {
    async function metric(name, range) {
      const rows = await request({
        username, fields: "username,insights.metrics(" + name + ").period(overall).time_range(" + range + ")",
      })
      const value = rows[0]?.insights?.data?.find(item => item.name === name)?.total_value?.value
      return Number.isSafeInteger(value) ? value : null
    }
    const [followers, reach] = await Promise.all([
      metric("total_followers", "lifetime"), metric("creator_reach", "last_14_days"),
    ])
    return { followers, reach }
  }
  const rows = await request({
    query, fields: "id,username,biography,country", limit: "12",
    ...(country ? { creator_countries: JSON.stringify([country]) } : {}),
  })
  return { creators: rows.filter(row => row.username).map(({ username, biography, country }) =>
    ({ username, biography, country })) }
}
