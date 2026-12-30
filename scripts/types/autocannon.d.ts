declare module 'autocannon' {
  interface Result {
    latency: { p97_5: number };
    requests: { average: number };
    non2xx: number;
    errors: number;
  }

  interface Options {
    url: string;
    connections: number;
    duration: number;
  }

  export default function autocannon(options: Options): Promise<Result>;
}
