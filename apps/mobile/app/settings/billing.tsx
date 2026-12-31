import { Redirect } from 'expo-router';
import { openMo } from '@/config/openmo';
import { OpenMoBilling } from '@/settings/OpenMoBilling';

export default function BillingSettingsScreen() {
  return openMo ? <OpenMoBilling /> : <Redirect href="/settings" />;
}
