import { CoreError } from '../../../../../core';
import { readSellerJson, requireSellerJsonOrigin } from '../../../../../integrations/seller-json-origin';
import { isOnPremInstallation } from '../../../../../installation-mode';
import { readStudioAssignment, readStudioState, studioRecord, studioVersion } from '../../../../../studio-pro-data';
import { studioLinkingEnabled, studioOwner, studioRequest } from '../../../../../studio-pro-server';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export async function POST(request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  try {
    if (!studioLinkingEnabled()) throw new CoreError(404);
    requireSellerJsonOrigin(request);
    const { tenant } = await params;
    const { token } = await studioOwner(tenant, 'appearance.publish');
    const onPrem = isOnPremInstallation();
    const change = studioRecord(await readSellerJson(request));
    const before = readStudioState(await studioRequest(tenant, token), onPrem);
    if (!before?.can_attach_license) throw new CoreError(404);
    if (change?.operation === 'start' && Object.keys(change).length === 1) {
      if (before.can_publish || before.license?.status === 'display_grace' || before.license?.status === 'cached_display') {
        throw new CoreError(409);
      }
      const result = await studioRequest(tenant, token, '/license/start', 'POST');
      const assignment = readStudioAssignment(result, onPrem, Date.now());
      if (!assignment) throw new CoreError(502);
      return Response.json(assignment, { status: 201, headers });
    }
    if (change?.operation !== 'confirm' || !studioVersion(change.assignment_id) ||
        change.confirmed !== true || Object.keys(change).length !== 3) throw new CoreError(422);
    const result = readStudioState(await studioRequest(tenant, token, '/license/confirm', 'POST', {
      assignment_id: change.assignment_id,
    }), onPrem);
    if (result?.license?.status !== 'confirmed') throw new CoreError(409);
    return Response.json({ confirmed: true }, { headers });
  } catch (error) {
    const allowed = [400, 401, 403, 404, 409, 410, 413, 422, 429, 503];
    const status = error instanceof CoreError && allowed.includes(error.status) ? error.status : 502;
    return Response.json({ error: status }, { status, headers });
  }
}
