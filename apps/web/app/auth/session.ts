import { createSessionClient } from '@qmath/authz';
import { cookies } from 'next/headers';

export async function sessionClient() {
  const supabaseUrl = process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const anonKey = process.env['SUPABASE_ANON_KEY'];
  if (supabaseUrl === undefined || anonKey === undefined) throw new Error('Supabase URL or anon key is not configured');
  const store = await cookies();
  return createSessionClient(
    {
      getAll: () => store.getAll(),
      setAll: (list) => {
        for (const { name, value, options } of list) store.set(name, value, options);
      },
    },
    { supabaseUrl, anonKey, secure: supabaseUrl.startsWith('https://') },
  );
}
