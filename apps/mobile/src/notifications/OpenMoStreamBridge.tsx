import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { getMobileAuthOwner, subscribeMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { subscribeSelfHostedRelayRoute } from '@/device-link/selfHostedRelayRouting';
import { subscribeAndroidPushAvailability } from './androidPushAvailability';
import { ChatNotificationsNative as Native, readChatBackgroundEnabled, subscribeChatBackground } from './chatBackground';
import Notifications from './nativeNotifications';
import { OpenMoTaskStream } from './openmoPushStream';
import { readPushEnabled, subscribePushPreferences } from './pushNotifications';

export function OpenMoStreamBridge() {
  const auth = useAuth();
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const title = 'OpenMo · ' + t('settings.notifications.backgroundActive');
  const stopLabel = t('settings.notifications.backgroundStop');
  const ready = auth.initialized && auth.isAuthenticated;
  useEffect(() => {
    if (!ready || Platform.OS !== 'android' || !Native?.configureOpenMoStream || !Native.stopOpenMoStream) return;
    const native = Native;
    const copy = { language, title, stopLabel };
    let signedOut = false;
    const stream = new OpenMoTaskStream({
      configureOpenMoStream: config => native.configureOpenMoStream!(config),
      stopOpenMoStream: () => native.stopOpenMoStream!(),
    }, async () => await readPushEnabled() && await readChatBackgroundEnabled() &&
      (await Notifications.getPermissionsAsync()).status === 'granted', () => AppState.currentState === 'active');
    const owner = getMobileAuthOwner();
    const refresh = (force = false) => {
      if (!signedOut) void stream.refresh(copy, force);
    };
    const stop = () => { signedOut = true; void stream.stop(); };
    const offOwner = subscribeMobileAuthOwner(() => {
      if (owner.generation !== getMobileAuthOwner().generation) stop();
    });
    const offRelay = subscribeSelfHostedRelayRoute(() => refresh());
    const offOptions = subscribeChatBackground(() => refresh());
    const offPush = subscribePushPreferences(out => out ? stop() : refresh());
    const offAvailability = subscribeAndroidPushAvailability(() => refresh());
    const state = AppState.addEventListener('change', value => {
      if (!signedOut && value === 'active') void stream.wake(copy);
    });
    const update = native.addListener('refreshRequested', event => refresh(event?.force === true));
    const status = native.addListener('openMoStreamChanged', event => stream.state(event.scope, event.connected));
    refresh();
    return () => {
      offOwner(); offRelay(); offOptions(); offPush(); offAvailability();
      state.remove(); update.remove(); status.remove();
      stop();
    };
  }, [ready, auth.accountGeneration, language, title, stopLabel]);
  return null;
}
