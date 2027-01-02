import { openMo } from '@/config/openmo';

export function showSharedTaskEntry(available: boolean | undefined): boolean {
  return !openMo || available === true;
}

export function agentNetBuildEnabled(): boolean {
  return !openMo || openMo.agentNet === true;
}
