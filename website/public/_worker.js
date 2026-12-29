// Temporary maintenance mode for every Cloudflare Pages route.
export default {
  fetch() {
    return new Response('OpenRegulations.ai is temporarily offline. Please try again later.', {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '3600',
      },
    });
  },
};
