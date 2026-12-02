// src/lib/stirling-pdf/client.ts

const STIRLING_URL = process.env.STIRLING_PDF_URL;
const API_KEY = process.env.STIRLING_PDF_API_KEY;

function assertEnv() {
  if (!STIRLING_URL) throw new Error('STIRLING_PDF_URL is not set');
  if (!API_KEY) throw new Error('STIRLING_PDF_API_KEY is not set');
}

function buildHeaders(): HeadersInit {
  assertEnv();
  return { 'X-API-KEY': API_KEY as string };
}

/**
 * Calls Stirling-PDF and returns the raw Response object.
 * It does NOT throw on non-2xx statuses. The caller must inspect `response.status`.
 * This makes handling 409 (already-optimized) trivial and reliable.
 */
export async function callStirlingRaw(
  endpoint: string,
  formData: FormData
): Promise<Response> {
  assertEnv();
  return fetch(`${STIRLING_URL}/api/v1/${endpoint}`, {
    method: 'POST',
    headers: buildHeaders(),
    body: formData,
  });
}

/**
 * Convenience wrapper that throws for any non-2xx response.
 * Use this for tools where you want a hard failure on any error.
 * Do NOT use this for compress-pdf because 409 is an expected outcome.
 */
export async function callStirling(
  endpoint: string,
  formData: FormData
): Promise<Response> {
  const res = await callStirlingRaw(endpoint, formData);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(
      `Stirling-PDF ${res.status} on ${endpoint}: ${text || res.statusText}`
    ) as Error & { status: number; endpoint: string };
    err.status = res.status;
    err.endpoint = endpoint;
    throw err;
  }
  return res;
}

/**
 * Async call. Returns a jobId for long-running tools: OCR, PDF→Word, large conversions.
 * Poll with getJobStatus(), download with getJobResult().
 */
export async function callStirlingAsync(
  endpoint: string,
  formData: FormData
): Promise<{ jobId: string }> {
  assertEnv();
  const res = await fetch(
    `${STIRLING_URL}/api/v1/${endpoint}?async=true`,
    { method: 'POST', headers: buildHeaders(), body: formData }
  );

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(
      `Stirling-PDF async ${res.status} on ${endpoint}: ${text || res.statusText}`
    );
  }
  const json = (await res.json()) as { jobId?: string };
  if (!json.jobId) throw new Error('Stirling-PDF did not return a jobId');
  return { jobId: json.jobId };
}

/** Poll job status: GET /api/v1/general/job/{id} */
export async function getJobStatus(jobId: string): Promise<{
  jobId: string;
  status: string;
  progress?: number;
  result?: string | null;
  error?: string | null;
}> {
  assertEnv();
  const res = await fetch(
    `${STIRLING_URL}/api/v1/general/job/${jobId}`,
    { headers: buildHeaders() }
  );
  if (!res.ok) throw new Error(`Job status ${res.status} for ${jobId}`);
  return res.json() as Promise<{
    jobId: string;
    status: string;
    progress?: number;
    result?: string | null;
    error?: string | null;
  }>;
}

/** Download finished job: GET /api/v1/general/job/{id}/result */
export async function getJobResult(jobId: string): Promise<Response> {
  assertEnv();
  const res = await fetch(
    `${STIRLING_URL}/api/v1/general/job/${jobId}/result`,
    { headers: buildHeaders() }
  );
  if (!res.ok) throw new Error(`Job result ${res.status} for ${jobId}`);
  return res;
}