// Shared by the web functions in /api.

export class Problem extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Wraps a function so it answers with JSON. `keep` is how long the host may reuse an answer, in seconds. */
export const respond = (keep, work) => async (request) => {
  try {
    const body = await work(new URL(request.url, 'http://localhost').searchParams);
    return Response.json(body, { headers: { 'Cache-Control': `public, max-age=0, s-maxage=${keep}` } });
  } catch (err) {
    const known = err instanceof Problem;
    if (!known) console.error(err);
    return Response.json(
      { error: known ? err.code : 'server', message: known ? err.message : 'Something broke on our side. Try again.' },
      { status: known ? err.status : 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
};

export async function get(url, headers = {}) {
  try {
    return await fetch(url, { headers: { 'User-Agent': 'FlipsidePlayer/1.0', 'Accept-Language': 'en', ...headers }, signal: AbortSignal.timeout(9000) });
  } catch {
    throw new Problem(502, 'offline', `Couldn't reach ${new URL(url).hostname}. Try again in a minute.`);
  }
}
