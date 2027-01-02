import type { CommunitySkill, SubmissionSummary } from '@cindy/maker-shared/openmo-submission';

export type OpenMoSubmissionRequest = { account: string } & (
  | { action: 'available' | 'mine' }
  | { action: 'submit'; skill: CommunitySkill }
  | { action: 'withdraw' | 'delete'; id: string }
);

export type OpenMoSubmissionResult =
  | { status: 'ok'; items: SubmissionSummary[] }
  | { status: 'unavailable' | 'invalid' | 'conflict' | 'limited' | 'failed' };

export type OpenMoSubmissionBridge = (request: OpenMoSubmissionRequest) => Promise<OpenMoSubmissionResult>;
