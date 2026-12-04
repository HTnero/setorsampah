/**
 * Global setup for the demo recording: makes compose services reachable inside this
 * container at the addresses a person uses on the laptop, such as notify-sink at
 * http://localhost:8025, by relaying those ports.
 *
 * DEMO_RELAY lists "port=host:port" pairs; empty means the app is already on localhost.
 */
import { createConnection, createServer, type Server, type Socket } from 'node:net';

export default async function relay(): Promise<() => Promise<void>> {
  const pairs = (process.env.DEMO_RELAY ?? '')
    .split(',')
    .map((pair) => pair.trim())
    .filter(Boolean);
  const servers: Server[] = [];
  const sockets = new Set<Socket>();
  for (const pair of pairs) {
    const [listen, target] = pair.split('=');
    const [host, port] = (target ?? '').split(':');
    if (!listen || !host || !port)
      throw new Error(`DEMO_RELAY entry "${pair}" is not port=host:port`);
    const server = createServer((client) => {
      const upstream = createConnection({ host, port: Number(port) });
      sockets.add(client);
      sockets.add(upstream);
      client.pipe(upstream).pipe(client);
      const close = (): void => {
        client.destroy();
        upstream.destroy();
        sockets.delete(client);
        sockets.delete(upstream);
      };
      for (const socket of [client, upstream]) {
        socket.on('error', close);
        socket.on('close', close);
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(Number(listen), '127.0.0.1', resolve);
    });
    servers.push(server);
  }
  return async () => {
    // Open connections would keep the servers, and so the run, alive.
    for (const socket of sockets) socket.destroy();
    await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  };
}
