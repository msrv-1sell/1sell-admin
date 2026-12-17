export function isOnPremInstallation() {
  return process.env.INTEGRATION_ACCESS_MODE === 'on-prem';
}
