import http from 'http';

// Tiny HTTP endpoint for Docker healthchecks; the worker has no other HTTP surface.
export function startHealthServer(port: number, isReady: () => Promise<boolean>) {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200).end('ok');
      return;
    }

    if (req.url === '/ready') {
      const ready = await isReady().catch(() => false);
      res.writeHead(ready ? 200 : 503).end(ready ? 'ready' : 'not ready');
      return;
    }

    res.writeHead(404).end();
  });

  return server.listen(port);
}
