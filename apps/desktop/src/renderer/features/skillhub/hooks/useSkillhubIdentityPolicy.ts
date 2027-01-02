import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { useMemo } from 'react';

import { deriveSkillhubIdentityPolicy, type SkillhubIdentity, type SkillhubIdentityPolicy } from '../../../../shared/skillhubIdentityPolicy';

export function useSkillhubIdentityPolicy(
  identity: SkillhubIdentity | null | undefined,
): SkillhubIdentityPolicy {
  return useMemo(
    () => deriveSkillhubIdentityPolicy(IS_OPENMO_DESKTOP ? null : identity),
    [identity?.membershipKind, identity?.orgSlug],
  );
}
