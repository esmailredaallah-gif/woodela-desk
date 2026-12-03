export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.pathname === '/') {
        url.pathname = '/index.html';
        return env.ASSETS.fetch(new Request(url, request));
      }

      if (url.pathname === '/index.html' || url.pathname === '/index') {
        url.pathname = '/';
        return Response.redirect(url, 301);
      }

      // Keep URLs created by the earlier extensionless deployment working.
      const alias = url.pathname.match(/^\/(products\/[a-z0-9-]+|wooden-trays|wooden-snack-boxes)\/?$/);
      if (alias) {
        url.pathname = `/${alias[1]}.html`;
        const asset = await env.ASSETS.fetch(new Request(url, { method: 'HEAD' }));
        if (asset.ok) return Response.redirect(url, 301);
      }
    }

    return new Response('Not found', { status: 404, headers: { 'X-Robots-Tag': 'noindex' } });
  },
};
