import type { NextConfig } from 'next';

const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The admin plane publishes client.json to a public Storage bucket on every flag or maintenance change. Without a
  // Supabase URL the path 404s, which the shell reads as "all modules available".
  rewrites: async () =>
    supabaseUrl
      ? [{ source: '/api/config/client.json', destination: `${supabaseUrl}/storage/v1/object/public/client-config/client.json` }]
      : [],
};

export default config;
