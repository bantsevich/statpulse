import { AddressInfo } from 'net';
import { afterEach, describe, expect, it } from 'vitest';
import { startHealthServer } from './health-server';

let server: ReturnType<typeof startHealthServer> | undefined;

afterEach(() => {
  server?.close();
});

async function get(path: string, isReady: () => Promise<boolean>) {
  server = startHealthServer(0, isReady);
  await new Promise((resolve) => server!.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}${path}`);
}

describe('startHealthServer', () => {
  it('answers /health with 200', async () => {
    expect((await get('/health', async () => false)).status).toBe(200);
  });

  it('answers /ready with 200 when ready', async () => {
    expect((await get('/ready', async () => true)).status).toBe(200);
  });

  it('answers /ready with 503 when not ready or the check throws', async () => {
    expect((await get('/ready', async () => false)).status).toBe(503);
    server?.close();
    expect(
      (
        await get('/ready', async () => {
          throw new Error('db down');
        })
      ).status,
    ).toBe(503);
  });

  it('answers unknown paths with 404', async () => {
    expect((await get('/metrics', async () => true)).status).toBe(404);
  });
});
