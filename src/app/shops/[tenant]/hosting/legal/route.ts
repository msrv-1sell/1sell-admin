import { checkAccess, core, CoreError, sellerToken, shopApi } from '../../../../core';
import { projectHostingLegal } from '../../../../hosting-legal-data';
import { isOnPremInstallation } from '../../../../installation-mode';
import { sellerLegalPolicy } from '../../../../seller-onboarding-legal';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(_request: Request, { params }: { params: Promise<{ tenant: string }> }) {
  try {
    if (isOnPremInstallation() || sellerLegalPolicy().mode !== 'required') throw new CoreError(404);
    const { tenant } = await params;
    const token = await sellerToken();
    const shop = await checkAccess(tenant, token, 'billing.manage');
    if (shop.tenant_id !== tenant || shop.role !== 'owner' || !shop.operations.includes('billing.manage')) {
      throw new CoreError(403);
    }
    const upstream = await core<unknown>(shopApi(tenant) + '/hosting/legal', { token });
    const result = projectHostingLegal(upstream);
    if (!result) throw new CoreError(502);
    return Response.json(result, { headers });
  } catch (error) {
    const status = error instanceof CoreError && [401, 403, 404].includes(error.status) ? error.status : 503;
    return Response.json({ error: status }, { status, headers });
  }
}
