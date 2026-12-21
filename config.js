// Public settings for the ticketing pages. Both keys below are meant to be public.
window.TALANTA_CONFIG = {
  supabaseUrl: 'https://nmxpnjcsgxetadbgocqf.supabase.co',
  // Supabase > Project Settings > API Keys > "Publishable key" (sb_publishable_...) or the legacy "anon" key
  // Paste the key for project nmxpnjcsgxetadbgocqf here. Until then checkout says "not connected".
  supabaseKey: '',
  // Cloudflare Turnstile site key ("Verify you are human" box in checkout).
  // Create one at Cloudflare > Turnstile > Add widget (domain talantacitysports.com) and paste the Site Key here.
  // Leave empty to hide the box.
  turnstileSiteKey: ''
};
