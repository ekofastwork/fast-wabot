/**
 * Verify Meta's webhook challenge only when a non-empty verification token is
 * configured. An absent token must never authorize an absent query parameter.
 */
export default defineEventHandler((event) => {
  const { whatsappVerifyToken } = useRuntimeConfig(event)
  if (typeof whatsappVerifyToken !== 'string' || !whatsappVerifyToken.trim()) {
    throw createError({ statusCode: 503, statusMessage: 'Webhook verification is not configured' })
  }

  const query = getQuery(event)
  const challenge = query['hub.challenge']
  if (
    query['hub.mode'] === 'subscribe'
    && query['hub.verify_token'] === whatsappVerifyToken
    && typeof challenge === 'string'
    && challenge.length > 0
  ) {
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
    return challenge
  }

  throw createError({ statusCode: 403, statusMessage: 'Webhook verification failed' })
})
