export type BillingSettingsIdentity = {
  mode: 'signed-out' | 'local' | 'cloud';
  membershipKind: 'personal' | 'org' | null;
  openMo?: boolean;
};

export function canAccessBillingSettings(identity: BillingSettingsIdentity): boolean {
  if (identity.openMo === true && identity.mode === 'local') return true;
  return identity.mode === 'cloud' && identity.membershipKind === 'personal';
}
