import { findNonce } from '../../core/lyrics/proof';
const scope = self as unknown as { onmessage: (event: MessageEvent<{ prefix: string; target: string; from: number; step: number }>) => void; postMessage(nonce: number): void };
scope.onmessage = ({ data: { prefix, target, from, step } }) => { scope.postMessage(findNonce(prefix, target, from, step, Infinity)!); };
