/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  transpilePackages: ['@clientsphere/shared'],
};

export default nextConfig;
