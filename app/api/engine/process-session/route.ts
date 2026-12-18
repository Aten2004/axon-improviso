import { proxyEngineTrigger } from '@/lib/engineProxy';

export async function POST(request: Request) {
  return proxyEngineTrigger(request, '/api/process-session');
}
