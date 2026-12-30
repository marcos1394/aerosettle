import { Buffer } from 'buffer';

// Load before the Devnet transaction builders, including unbundled Vite development.
(globalThis as typeof globalThis & { Buffer: typeof Buffer }).Buffer = Buffer;
