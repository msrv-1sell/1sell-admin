import { CoreError, internalCoreResponse } from '../../../../../../core';
import { isExtensionEnrollmentProduct, projectEnrollmentStart, projectEnrollmentState,
  readEnrollmentRequest } from '../../../../../../integrations/extension-enrollment';
import { enrollmentSession, extensionEnrollmentEnabled, internalEnrollmentPath } from '../../../../../../integrations/extension-enrollment-server';
import { requireSellerJsonOrigin } from '../../../../../../integrations/seller-json-origin';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

async function readJson(request: Request) {
  const maximum = 512;
  if (Number(request.headers.get('content-length')) > maximum) throw new CoreError(413);
  const reader = request.body?.getReader();
  if (!reader) throw new CoreError(422);
  try {
    const bytes = new Uint8Array(maximum);
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))) as unknown;
      if (length + value.byteLength > maximum) throw new CoreError(413);
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError(422);
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ tenant: string; product: string }> }) {
  try {
    if (!extensionEnrollmentEnabled()) throw new CoreError(404);
    const { tenant, product } = await params;
    if (!isExtensionEnrollmentProduct(product)) throw new CoreError(404);
    requireSellerJsonOrigin(request);
    const { token } = await enrollmentSession(tenant, product);
    const change = readEnrollmentRequest(await readJson(request));
    if (!change) throw new CoreError(422);
    const { operation } = change;
    const id = operation === 'start' ? undefined : change.assignmentId;
    const response = await internalCoreResponse(`${internalEnrollmentPath(tenant)}/${operation}`, {
      token, method: 'POST', body: id ? { assignment_id: id, expected_product_id: product } : { product_id: product },
    });
    if (response.status === 404) {
      const body = await response.json().catch(() => undefined) as { error?: { code?: unknown } } | undefined;
      if (body?.error?.code === 'extension_enrollment_disabled') {
        return Response.json({ error: 404, reason: 'disabled' }, { status: 404, headers });
      }
    }
    if (!response.ok) throw new CoreError(response.status);
    const wire: unknown = await response.json();
    const result = operation === 'start' ? projectEnrollmentStart(wire) : projectEnrollmentState(wire, id);
    if (!result) throw new CoreError(502);
    return Response.json(result, { headers });
  } catch (error) {
    const allowed = [400, 401, 403, 404, 409, 410, 413, 422, 429, 503];
    const status = error instanceof CoreError && allowed.includes(error.status) ? error.status : 502;
    return Response.json({ error: status }, { status, headers });
  }
}
