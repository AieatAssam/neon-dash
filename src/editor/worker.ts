/// <reference lib="webworker" />
/** Analysis worker: compiles and plays editor documents off the main thread. */
import { handle, type AnalysisRequest } from './analysis';

self.onmessage = (e: MessageEvent<AnalysisRequest>) => {
  const res = handle(e.data);
  (self as unknown as Worker).postMessage(res);
};
