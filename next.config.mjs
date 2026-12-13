/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  experimental: { useTypeScriptCli: false, serverActions: { bodySizeLimit: '11mb' } }
};
