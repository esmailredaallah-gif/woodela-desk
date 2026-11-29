export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/') {
      return new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
    }

    url.pathname = '/index.html';
    return env.ASSETS.fetch(new Request(url, request));
  },
};
