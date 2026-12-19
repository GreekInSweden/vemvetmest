import { supabase } from './supabaseClient';

// Anropar spel-API:erna (guess/hint/reveal) och skickar med inloggningen
// om man är inloggad, så servern kan avgöra om spelet är gratis eller
// kräver medlemskap. Anonyma besökare skickar ingen token - de kan bara
// spela de spel som är gratis för alla.
export async function gameApi(path, body) {
  const { data } = await supabase.auth.getSession();
  const headers = { 'Content-Type': 'application/json' };
  const token = data?.session?.access_token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
}
