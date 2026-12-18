const DIDIT_SESSION_URL = 'https://verification.didit.me/v3/session/'

export type DiditSessionResult =
  | { ok: true; sessionId: string; url: string }
  | { ok: false; code: string }

export function diditSessionRequestBody(input: {
  workflowId: string
  profileId: string
  callbackUrl: string
}): { workflow_id: string; vendor_data: string; callback: string } {
  return {
    workflow_id: input.workflowId,
    vendor_data: input.profileId,
    callback: input.callbackUrl,
  }
}

/**
 * Didit returns an unfinished session for the same vendor_data instead of
 * billing a new one. A finished session comes back as a new session_id.
 */
export async function createDiditVerificationSession(input: {
  profileId: string
  callbackUrl: string
  fetchImpl?: typeof fetch
}): Promise<DiditSessionResult> {
  const apiKey = process.env.DIDIT_API_KEY?.trim() ?? ''
  const workflowId = process.env.DIDIT_WORKFLOW_ID?.trim() ?? ''
  if (!apiKey || !workflowId) return { ok: false, code: 'not_configured' }

  const fetchImpl = input.fetchImpl ?? fetch
  let response: Response
  try {
    response = await fetchImpl(DIDIT_SESSION_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(
        diditSessionRequestBody({
          workflowId,
          profileId: input.profileId,
          callbackUrl: input.callbackUrl,
        })
      ),
    })
  } catch {
    return { ok: false, code: 'network' }
  }

  if (!response.ok) return { ok: false, code: `http_${response.status}` }

  let payload: unknown
  try {
    payload = (await response.json()) as unknown
  } catch {
    return { ok: false, code: 'invalid_json' }
  }

  if (!payload || typeof payload !== 'object') {
    return { ok: false, code: 'invalid_response' }
  }
  const sessionId = (payload as { session_id?: unknown }).session_id
  const url = (payload as { url?: unknown }).url
  if (
    typeof sessionId !== 'string' ||
    sessionId.length === 0 ||
    typeof url !== 'string' ||
    !url.startsWith('https://')
  ) {
    return { ok: false, code: 'invalid_response' }
  }

  return { ok: true, sessionId, url }
}
