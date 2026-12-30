import { createClient } from '@supabase/supabase-js';

// Your Supabase project's address and public key, from the .env.local file in the
// project folder (see the setup steps). The public ("anon") key is meant to be in
// the browser; your data is protected by the rules in supabase/setup.sql.
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

// null until Supabase is set up: the app then works on its own, saving only in
// this browser, like before.
export const supabase = url && key ? createClient(url, key) : null;
