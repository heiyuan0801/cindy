export const skillAudience = 'https://relay.openmo.dev/skills-hub';
export const skillScope = 'skillhub:write';
export const publishCapability = 'community-publish-v1';
export const skillTicket = /^omst_[A-Za-z0-9_-]{43}$/;
export const skillSession = /^omss_[A-Za-z0-9_-]{43}$/;
export const skillAccount = /^[1-9]\d{0,19}$/;
export const submissionId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const skillVersion = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
export const submissionCategories = ['office', 'development', 'data'] as const;
export const submissionStates = ['pending_review', 'approved', 'rejected', 'withdrawn', 'superseded'] as const;

export type CommunitySkill = {
  slug: string;
  version: string;
  displayName: string;
  category: typeof submissionCategories[number];
  description: string;
  instructions: string;
  license: 'Apache-2.0';
};
export type SubmissionSummary = Pick<CommunitySkill, 'slug' | 'version' | 'displayName'> & {
  id: string;
  status: typeof submissionStates[number];
  reason?: string;
};

export function isCommunitySlug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && /^community-(?!openmo(?:-|$))[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function isPublicSkillSlug(value: unknown): value is string {
  return isCommunitySlug(value) || (typeof value === 'string' && value.length <= 64 && /^openmo-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value));
}

export function sensitiveSkillText(text: string) {
  return /-----BEGIN [\w ]*PRIVATE KEY-----|om(?:d|a|rt|st|ss)_[\w-]{16,}|omk\.[\w-]{16,}|(?:sk-|gh[pousr]_|github_pat_)[\w-]{16,}|Bearer\s+[\w.+/-]{16,}/i.test(text);
}

export function skillLabel(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max && v.trim() === v &&
    !/[\p{C}<>]/u.test(v) && !sensitiveSkillText(v);
}

export function isCommunitySkill(value: unknown): value is CommunitySkill {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype ||
    Object.keys(value).sort().join(',') !== 'category,description,displayName,instructions,license,slug,version') return false;
  const data = value as CommunitySkill;
  return data.license === 'Apache-2.0' && isCommunitySlug(data.slug) && typeof data.version === 'string' && skillVersion.test(data.version) &&
    submissionCategories.includes(data.category) && skillLabel(data.displayName, 80) && skillLabel(data.description, 512) &&
    typeof data.instructions === 'string' && data.instructions.length <= 60000 && !!data.instructions.trim() &&
    !/[\u0000-\u0008\u000b-\u001f\u007f\p{Cs}]/u.test(data.instructions) &&
    new TextEncoder().encode(data.instructions).length <= 60000 && !sensitiveSkillText(data.instructions) &&
    !sensitiveSkillText(data.slug);
}
