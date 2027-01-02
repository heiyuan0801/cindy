import { isPublicSkillSlug } from '@cindy/maker-shared/openmo-submission';
import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';

export function canLookupMarketSkill(skill: SkillhubSkill): boolean {
  if (!IS_OPENMO_DESKTOP) return true;
  const record = skill.registryEntry;
  return record?.catalogScope === 'market' && record.origin === 'installed'
    && isPublicSkillSlug(skill.registrySkillName ?? skill.name);
}
