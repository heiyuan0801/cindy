import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { CURRENT_CINDY_REGION } from './brandRegion';

export interface LegalLinks {
  termsOfService: string;
  privacyPolicy: string;
  giftCardTerms: string;
}

const CN_LEGAL_LINKS: LegalLinks = {
  termsOfService: 'https://cindy.cn/terms',
  privacyPolicy: 'https://cindy.cn/privacy',
  giftCardTerms: 'https://cindy.cn/gift-card-terms',
};

const GLOBAL_LEGAL_LINKS: LegalLinks = {
  termsOfService: 'https://cindy.app/terms',
  privacyPolicy: 'https://cindy.app/privacy',
  giftCardTerms: 'https://cindy.app/gift-card-terms',
};

const upstream = CURRENT_CINDY_REGION === 'global' ? GLOBAL_LEGAL_LINKS : CN_LEGAL_LINKS;

export const LEGAL_LINKS: LegalLinks = IS_OPENMO_DESKTOP ? {
  ...upstream,
  termsOfService: 'https://openmo.dev/terms',
  privacyPolicy: 'https://openmo.dev/privacy',
} : upstream;

