English · [Русский](README.ru.md)

# 1sell Admin

1sell Admin is the seller dashboard for the 1sell commerce stack. It is a Next.js application and a server-side gateway to Core. Owners and staff use it to manage the catalog, inventory and order fulfillment according to their shop permissions. Owners can also manage staff access and view shop settings.

| Repository | Role |
| --- | --- |
| `1sell-admin` | Seller dashboard and server-side gateway |
| [1sell Core](https://github.com/msrv-1sell/1sell-core) | Commerce API, data storage, authentication and authorization |
| [1sell Storefront](https://github.com/msrv-1sell/1sell-storefront) | Buyer-facing catalog, cart and checkout |

## Self-hosting and SaaS

You can run this repository under the [MIT license](LICENSE) against your own Core instance. The dashboard shares Core's data and does not run its own database. The storefront is optional for seller work. Run it against the same Core to try the buyer side of the same shop.

Hosted SaaS features such as self-service onboarding, hosted plans and billing, payment and shipping profiles, and AI tools depend on Core, operator configuration and shop permissions. Connector cards describe integrations and their requirements. A card marked **Preview** does not establish production availability or grant a license or key. Several integrations, including YooKassa, CDEK and marketplace connectors, target the Russian market. Some seller forms assume RUB. Check each integration's country, currency, provider and access requirements for your deployment.

The application defaults to Russian. The Integrations catalog, supported checkout provider profile editors and Storefront Appearance support Russian and English. Choose **English** in those sections or add `?lang=en` to the corresponding page. This setting applies to the section. The English README does not change the application's locale.

## Start locally

You need Git, Node.js 24 and npm for the dashboard. The commands below use a POSIX shell. For a fresh Core instance, use Docker with the Compose plugin. If you already have a compatible local Core, skip its startup commands. Keep the development services and the Core operator panel on a trusted local network. See the [Core setup guide](https://github.com/msrv-1sell/1sell-core#run-locally) for server configuration.

```sh
git clone https://github.com/msrv-1sell/1sell-core.git
cd 1sell-core
cp .env.example .env
docker compose up -d --build app
docker compose exec -T app alembic upgrade head
curl --fail --retry 20 --retry-connrefused --retry-delay 1 http://localhost:8000/readyz
curl --fail http://localhost:8000/healthz
```

When testing background jobs, start the worker and scheduler after the migration.

```sh
docker compose up -d --build celery-worker celery-beat
```

Open another terminal in the parent directory where you cloned Core.

```sh
git clone https://github.com/msrv-1sell/1sell-admin.git
cd 1sell-admin
npm ci
CORE_BASE_URL=http://localhost:8000 npm run dev
```

Open `http://localhost:4000`. `CORE_BASE_URL` is a server-side setting. Use the Core server or its ingress without the `/api/v1` suffix. The dashboard reads the available sign-in methods from Core. If your sign-in flow uses one-time codes, configure email delivery to a test inbox in Core.

Use these steps to give a test account owner access.

1. In Core's local operator panel at `/admin/tenants`, select a synthetic shop and issue an owner invitation for the test email address.
2. Sign in to the dashboard with that confirmed address. In the email-code flow, use **Confirm email for invitation** (**Подтвердить почту для приглашения**) first if needed. Request a fresh sign-in code after confirming the address.
3. Use **Accept invitation** (**Принять приглашение**) and enter the shop ID and the invitation token supplied by the Core operator. An account with no active seller membership will see an empty shop list.

To run the [buyer storefront](https://github.com/msrv-1sell/1sell-storefront) against the same Core, use another terminal in the parent directory.

```sh
git clone https://github.com/msrv-1sell/1sell-storefront.git
cd 1sell-storefront
npm ci
CORE_API_BASE_URL=http://localhost:8000/api/v1 npm run dev
```

The storefront runs on port 3000 by default. In SaaS deployments, use a verified storefront host for Core's auth and metadata routes. Seller API routes identify the shop separately, and Core checks access for that shop.

## Seller workflows

- Owners and staff with catalog permissions can edit products, variants, prices and stock. Cover uploads accept JPEG, PNG and WebP files up to 900 KiB. Imported photos remain in the gallery.
- Staff with order permissions can move orders through allowed fulfillment stages. Owners with export permission can download a JSON page of orders without delivery addresses. Use the order navigation or the response's `next_offset` to continue.
- Owners can invite staff, revoke access and view verified domains. Core handles domain verification and determines plan and billing access. The SaaS plan section shows applicable limits, paid periods and invoice history. Customer payments for orders use the shop's payment profile.
- Where enabled, owners can publish seller details, links to sale terms, and pickup or delivery settings. Core records the applicable sale-terms revision when the buyer accepts it at checkout.

## Build and run behind HTTPS

```sh
npm ci
npm run build
CORE_BASE_URL=http://localhost:8000 npm start
```

Use the actual Core address reachable from the dashboard server. Put the dashboard on port 4000 behind a trusted HTTPS reverse proxy. Preserve the dashboard's trusted public host for Next.js Server Actions origin checks. The production session cookie is HTTP-only and secure, and it expires with the Core access token. Core checks active membership and operation permissions on shop requests. Treat invitations, session tokens, provider credentials and merchant data as private. Keep runtime configuration on the server and use synthetic data in logs, examples and bug reports.

## Integrations

The Extension center brings together connector profiles and storefront designs. It reads a checked-in [registry snapshot](src/app/integrations/registry.json) and a separate [delivery snapshot](src/app/integrations/delivery.json) without fetching a remote registry. Core controls access to each catalog and reports what is configured for the current shop. Package versions in the delivery snapshot identify releases. For additional order channels returned by Core, the matching registry card supplies the display name. Those orders are read-only in the dashboard.

YooKassa and CDEK profile indicators reflect test configuration for the current shop. A configured profile indicator does not verify connectivity. Profile management and checks are available only when supported and authorized by Core. The legacy `configured-test` option checks the shop's existing test profile. Use test credentials and a synthetic shop when verifying checkout behavior.

Use these commands to update or check the snapshot against an approved local registry file.

```sh
npm run registry:import -- /path/to/registry.json
npm run registry:import -- --check /path/to/registry.json
npm run registry:import -- --delivery /path/to/delivery.json
npm run registry:import -- --check --delivery /path/to/delivery.json
```

## SaaS onboarding and documents

`SELLER_LEGAL_NOTICES` is an optional server-side JSON object. Set it only after the documents have been approved for publication. It requires `approved: true`, a nonempty `version` of at most 64 characters, and five HTTPS URLs without embedded credentials.

| Key | Document |
| --- | --- |
| `privacy` | Privacy policy |
| `offer` | SaaS agreement |
| `processing` | Personal data processing terms |
| `tariffs` | Plan terms |
| `ai` | AI use terms |

The links appear before sign-in and registration, and inside the dashboard. Opening a link is a user action. The link block does not record acceptance. Known draft revisions are rejected.

For strict SaaS onboarding, set `SAAS_LEGAL_MODE=required` in both Core and the dashboard. Use named HTTPS hosts on the standard port, with no query strings or fragments in the document URLs. The approved revision and all five URLs must match the package that Core makes available to that account. The seller reviews the assigned shop address and provides two separate confirmations. Core binds a six-digit onboarding code to the package and records the receipt, which the authorized owner can open or print. If the package or address changes, review the new package and request a new code. With `pilot` or the setting omitted, the previous four-digit shop onboarding flow remains available. An unknown value blocks onboarding. For a self-hosted dashboard that inherits the same environment, set `INTEGRATION_ACCESS_MODE=on-prem` explicitly.

In `required` mode, `SELLER_LEGAL_CONTACT_URL` can provide an approved HTTPS contact channel. The dashboard does not add seller data to the URL or collect complaints. The owner sees shop restrictions only when Core reports them and grants access. New SaaS and AI pack invoices remain unavailable pending review of the signed individual terms. Existing invoice history remains accessible with the appropriate permission.

## SaaS extension enrollment

The enrollment screen is off by default. In an isolated SaaS acceptance environment, set `SAAS_EXTENSION_ENROLLMENT_ENABLED=1` in the dashboard and configure the corresponding internal seller endpoints in Core. Set `SAAS_EXTENSION_STUDIO_TEST_ENABLED=1` in both environments only for the synthetic Studio Pro scenario. Owners link a GitSell.ru subscription to one shop. Core verifies the link and reports the result separately from extension activation. The dashboard keeps the one-time code in the current page and recovers the status from Core after a reload.

## Tests and API compatibility

Run these checks from the repository root.

```sh
npm ci
npm run lint
npm test
npm run build
```

[GitHub Actions](.github/workflows/ci.yml) runs these checks with Node.js 24. Tests exercise server-side authorization, shop boundaries and responses from a simulated Core. The [OpenAPI snapshot](contracts/http/core.openapi.yaml), [DTO schemas](contracts/schemas/dto) and [checksum manifest](contracts/core-openapi.lock.json) belong together. When syncing a contract update from Core, update all three and rerun `npm test`.

For optional browser checks, make Playwright and Chromium available locally. Set `PLAYWRIGHT_MODULE` to the entry point of an existing Playwright installation if it is outside this project. Set `PLAYWRIGHT_EXECUTABLE_PATH` if you need to use a specific Chromium binary. Run the scripts from the repository root. They start isolated dashboard instances with synthetic Core responses.

```sh
node tests/integrations-browser.mjs
node tests/seller-onboarding-legal-browser.mjs required
```

For a full manual check, start both web applications against one synthetic Core instance. Give two shops different products and orders. Confirm that the assigned owner can open their own shop, that a different shop is denied, and that order exports contain only the authorized shop's records. Use the [pilot acceptance scenarios in Russian](tests/pilot-scenarios.md) for role, invitation, catalog, fulfillment and export cases.
